import * as THREE from 'three';
import {staticSite,releaseAssets,DISCONNECTED,offlineCloud} from './site-mode.mjs';
import { createTerrain, terrainSampling } from './orbit-terrain.mjs';
import { createRelief, reliefLighting } from './orbit-relief.mjs';
import { createMoon } from './orbit-moon.mjs';
import { footprintUniforms, footprintShader } from './ground-footprint.mjs';
import { loadRaster, compactDayRaster, overview, redPixels } from './orbit-raster.mjs';
import { auroraSize, auroraLattice, auroraPhase, auroraShader, atmosphereColumns, emissionColumns, glowGrid, airglowPhase, CLOUD_CYCLE_HOURS, CLOUD_RADIUS, CLOUD_REGIONS, setCloudClock } from './orbit-imagery.mjs';

const ASSETS = '/orbit-assets/';
const POLAR_RATIO = 6356.752 / 6378.137;

const globeVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  varying vec3 surface;

  void main() {
    surface = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const geography = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  varying vec3 surface;
  uniform vec3 sunDirection;

  vec3 globeNormal(vec3 position) {
    return normalize(vec3(position.x, position.y / ${POLAR_RATIO*POLAR_RATIO}, position.z));
  }

  vec2 mapCoordinates(vec3 normal) {
    float longitude = atan(-normal.z, normal.x);
    return vec2(0.5 + longitude / 6.28318530718, 0.5 + asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265359);
  }

  // Neighbors on opposite sides of the date line are only a pixel apart.
  // An implicit derivative there spans the entire map and produces a dashed
  // seam from the coarsest mip level. Use the short wrapped difference.
  vec4 mapSample(sampler2D image, vec2 uv, float bias) {
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    dx.x -= round(dx.x);
    dy.x -= round(dy.x);
    float scale = exp2(bias);
    return textureGrad(image, uv, dx * scale, dy * scale);
  }

  float square(float x) { return x * x; }

  float sunClearance() {
    vec3 scale = vec3(1.0, 1.003364, 1.0);
    vec3 eye = cameraPosition * scale;
    vec3 axis = normalize(sunDirection * scale);
    return (length(eye - axis * min(0.0, dot(eye, axis))) - 1.0) * 6378.137;
  }

  // Glare from the disk spills across both sides of the horizon.
  vec3 glare(float angle) {
    float clearance = sunClearance();
    float visibility = smoothstep(-10.0, 8.0, clearance);
    vec3 tint = mix(vec3(1.0, 0.23, 0.016), vec3(1.0, 0.86, 0.61), smoothstep(0.0, 190.0, clearance));
    return tint * visibility * (5.3 * exp(-angle * 63.0) + 0.25 * exp(-angle * 16.0));
  }

  // Projected light on a geodetic grid. "km" measures displacement on the sphere.
  vec2 solarOffset(vec3 n, float km) {
    vec3 east = normalize(vec3(n.z, 1e-6, -n.x));
    vec3 north = cross(n, east);
    vec2 tangent = vec2(dot(sunDirection, east) / max(0.08, length(n.xz)), 2.0 * dot(sunDirection, north));
    return tangent * (km / 40075.0);
  }

  uniform sampler2D airColumns;
  uniform float exposureGain;
  // RGB extinction per km. Ozone absorbs but does not scatter into the ray.
  const vec3 rayleigh = vec3(0.00580, 0.01356, 0.03310);
  const vec3 ozone = vec3(0.00065, 0.00188, 0.000085);
  const float haze = 0.00444;
  const vec3 solarWhite = vec3(1.075, 1.12, 1.20);

  float horizonCosine(float h) {
    return -sqrt(h * (12756.274 + h)) / (6378.137 + h);
  }

  vec3 columnsAt(float h, float mu, float horizon) {
    vec2 at = sqrt(clamp(vec2((mu - horizon) / (1.0 - horizon), h * 0.01), 0.0, 1.0));
    vec2 size = vec2(textureSize(airColumns, 0));
    return textureLod(airColumns, (at * (size - 1.0) + 0.5) / size, 0.0).rgb;
  }

  vec3 extinction(vec3 column) {
    return rayleigh * column.x + haze * column.y + ozone * column.z;
  }

  vec3 solarBeam(float h, float mu) {
    float horizon = horizonCosine(h);
    float disk = smoothstep(-0.00465, 0.00465, mu - horizon);
    return solarWhite * disk * exp(-extinction(columnsAt(h, mu, horizon)));
  }

  // Phase functions normalized to unit mean over a sphere. The haze is
  // forward scattering (Henyey-Greenstein with g=0.78 and albedo 0.9).
  vec2 phaseWeights(float cosine) {
    float inv = inversesqrt(max(0.0484, 1.6084 - 1.56 * cosine));
    return vec2(0.75 * (1.0 + cosine * cosine), 0.9 * 0.3916 * inv * inv * inv);
  }

  vec3 scattered(vec3 column, vec3 tau, vec2 phase, vec3 beam, float sun) {
    vec3 source = rayleigh * column.x * phase.x + haze * column.y * phase.y;
    // Low-order diffuse skylight keeps the shadowed edge of the air visible.
    vec3 diffuse = vec3(0.016, 0.079, 0.267) * smoothstep(-0.12, 0.12, sun);
    return (0.285 * beam * source + diffuse * rayleigh * column.x) / max(tau, vec3(1e-7));
  }

  // A single front-to-back integral on BOTH sides of the limb. Only
  // grazing rays need it. Start/end are signed distances from the closest
  // point on the ray to Earth's center, so the ground can truncate the path.
  vec3 integrateAir(float radius, float axialSun, float cosine, float first, float last,
                    int steps, vec3 background, out vec3 transmission) {
    float ds = (last - first) / float(steps);
    vec2 phase = phaseWeights(cosine);
    vec3 radiance = vec3(0.0);
    transmission = vec3(1.0);
    for (int i = 0; i < steps; i++) {
      float d = first + (float(i) + 0.5) * ds;
      float r = sqrt(radius * radius + d * d);
      float z = max(0.0, r - 6378.137);
      float mu = (axialSun + d * cosine) / r;
      vec3 column = ds * vec3(exp(-z / 8.0), exp(-z / 1.2), max(0.0, 1.0 - abs(z - 25.0) / 15.0));
      vec3 tau = extinction(column);
      vec3 segment = exp(-tau);
      vec3 beam = solarBeam(z, mu);
      radiance += transmission * (1.0 - segment) * scattered(column, tau, phase, beam, mu);
      transmission *= segment;
    }
    return radiance + transmission * background;
  }

  uniform bool lowDetail;
  ${auroraShader}
  uniform vec4 glowPhase;
  // Two field samples per half-chord, in Earth-fixed coordinates. A sum of
  // traveling modes avoids UV seams or polar pinching. Their amplitude and
  // the visible RGB response are quiet-night approximations, not live data.
  vec3 nightEmission(vec4 column, vec3 low, vec3 high) {
    float darkness = 1.0 - smoothstep(-0.27, -0.025, dot(low,sunDirection));
    float upperNight = 1.0 - smoothstep(-0.36, -0.045, dot(high,sunDirection));
    float tide = sin(dot(low,vec3(4.6,7.1,-3.2)) + glowPhase.x);
    float swell = sin(dot(low,vec3(19.,-13.,21.)) - glowPhase.y + 1.6*tide);
    float waves = sin(dot(low,vec3(-73.,52.,37.)) + glowPhase.z + 2.2*swell);
    float ripple = sin(dot(low,vec3(168.,109.,-51.)) - glowPhase.w + 1.8*waves);
    float field = 1.0 + .23*tide + .15*swell;
    float green = field + .095*waves + .045*ripple;
    float warm = 1.0 + .17*swell - .10*waves + .065*ripple;
    float red = 1.0 + .32*sin(dot(high,vec3(-4.,12.,5.)) - glowPhase.x)
                    + .15*dot(high.xz,vec2(sunDirection.z,-sunDirection.x));
    // OH visible tail, Na D doublet, O I 557.7 nm, O I 630.0 nm.
    return darkness * (warm * (column.x * vec3(17.,4.8,2.4) + column.y * vec3(11.,6.,1.1))
                     + green * column.z * vec3(14.,59.,17.))
                     * 1.e-6 + upperNight * red * column.w * vec3(28.,5.,3.) * 1.e-6;
  }

  // Rays intersecting the solid Earth can see only one side of a shell.
  // The emitting column ends at the eye for terrain and begins there for sky.
  vec3 slantGlow(vec3 origin, vec3 path, float eyeH, float radius, bool outward) {
    vec4 centers = vec4(87.,91.,96.,250.);
    vec4 width = vec4(8.,8.5,9.,79.);
    vec4 fraction = smoothstep(centers-width,centers+width,vec4(eyeH));
    if (outward) fraction = 1. - fraction;
    vec4 ratio = radius / (6378.137 + centers);
    vec4 slant = inversesqrt(max(vec4(.001), 1. - ratio*ratio));
    float d = dot(origin,path);
    vec3 tangent = origin - d*path;
    vec3 lower = tangent + path * sqrt(max(0.,square(6472.137)-square(radius)));
    vec3 upper = tangent + path * sqrt(max(0.,square(6628.137)-square(radius)));
    return nightEmission(slant * fraction, normalize(lower), normalize(upper));
  }

  vec3 throughAir(vec3 light, float mu, float sun, float sunward, float altitude) {
    vec3 column = columnsAt(altitude, mu, horizonCosine(altitude));
    // A descending camera may be inside the air rather than above it.
    float eyeHeight = max(0.0, (length(cameraPosition * vec3(1.,1.003364,1.)) - 1.) * 6378.137);
    if (eyeHeight < 100.0) {
      float ratio = min(1.0, (6378.137 + altitude) / (6378.137 + eyeHeight));
      float exitMu = sqrt(max(0.0, 1.0 - square(ratio) * (1.0 - square(mu))));
      column = max(vec3(0.0), column - columnsAt(eyeHeight, exitMu, horizonCosine(eyeHeight)));
    }
    vec3 tau = extinction(column);
    vec3 transmittance = exp(-tau);
    // Single-scattering quadrature for the wide disk. Evaluate sunlight
    // nearer the observer at long slant ranges as the far air is obscured.
    float travel = 12.0 / (mu + sqrt(mu * mu + 12.0 / 6378.137));
    float localSun = sun - travel * (sunward + mu * sun) / 6378.137;
    vec3 beam = solarBeam(altitude + 6.0, localSun);
    vec3 source = scattered(column, tau, phaseWeights(sunward), beam, localSun);
    vec3 color = light * transmittance + source * (1.0 - transmittance);
    // The sky shell already draws the limb and aurora. During startup
    // use single scattering over the disk until both detailed passes link.
    #ifndef ORBIT_STARTUP
    if (mu < 0.085 && eyeHeight > 100.0) {
      float r = 6378.137 + altitude;
      float radius = r * sqrt(1.0 - mu * mu);
      float end = -r * mu;
      float start = -sqrt(6478.137 * 6478.137 - radius * radius);
      vec3 transmission;
      vec3 rim = integrateAir(radius, r * sun - end * sunward, sunward, start, end, 8, light, transmission);
      color = mix(rim, color, smoothstep(0.005, 0.085, mu));
    }
    if (eyeHeight>79. && sun<.36 && (mu<.35 || (auroraActivity>0. && abs(surface.y)>.24))) {
      vec3 scale = vec3(1.,1.003364,1.);
      vec3 origin = surface * scale * 6378.137;
      vec3 path = normalize((cameraPosition - surface) * scale);
      float radius = length(origin - path*dot(origin,path));
      if(mu<.35)color += (1. - smoothstep(.16,.35,mu)) * slantGlow(origin,path,eyeHeight,radius,false);
      float first=dot(origin,path);
      color+=curtains(origin-first*path,path,radius,max(0.,first),dot(cameraPosition*scale*6378.137,path));
    }
    #endif
    if (sunward > 0.87) color += glare(sqrt(max(0.0, 2.0 - 2.0 * sunward)));
    return color;
  }

  // Smooth film shoulder instead of clipping individual bright cloud channels.
  vec3 expose(vec3 linearLight) {
    vec3 x = max(linearLight * exposureGain, vec3(0.0));
    vec3 film = x * (1.36 + x) / (1.0 + x * (1.70 + x));
    float gray = dot(film, vec3(0.2126, 0.7152, 0.0722));
    return clamp(mix(vec3(gray), film, 1.15), 0.0, 1.0);
  }
`;

export const cloudMotion = /* glsl */ `
  uniform sampler2D cloudFlow;
  // Newest scan age (minutes), estimate fraction, playback offset (hours), blend.
  uniform vec4 cloudClock;
  const float cycleHours = ${CLOUD_CYCLE_HOURS.toFixed(2)};
  struct CloudPath { vec4 shift; vec4 rate; };

  // Trace backwards through the wind, updating the midpoint velocity
  // each hour. Averaging along the path keeps regional detail aligned
  // with the global cloud deck even as the wind changes direction.
  vec2 parcelRate(sampler2D field, vec2 uv, vec2 first, float hours) {
    vec2 scale = 1.0 / (16.0 * vec2(360.0, 180.0));
    float dt = min(hours, 1.0);
    vec2 rate = (textureLod(field, uv - first * scale * (0.5 * dt), 0.0).rg * 255.0 - 128.0) * scale;
    if (hours <= 1.0) return rate;
    vec2 shift = rate;
    for (int i = 1; i < 4; ++i) {
      float remaining = hours - float(i);
      if (remaining <= 0.0) break;
      dt = min(1.0, remaining);
      vec2 at = uv - shift;
      vec2 midpoint = at - (textureLod(field, at, 0.0).rg * 255.0 - 128.0) * scale * (0.5 * dt);
      shift += (textureLod(field, midpoint, 0.0).rg * 255.0 - 128.0) * scale * dt;
    }
    return shift / hours;
  }

  CloudPath cloudDrift(sampler2D field, vec4 clock, vec2 uv) {
    if (clock.y <= 0.0) return CloudPath(vec4(0.), vec4(0.));
    vec3 sample0 = textureLod(field, uv, 0.0).rgb * 255.0;
    float hours = clamp((clock.x + sample0.b) / 60.0, 0.0, 1.0) * clock.y + clock.z;
    vec2 first = sample0.rg - 128.0;
    vec2 a = parcelRate(field, uv, first, hours);
    vec2 b = vec2(0.);
    if (clock.w > 0.) b = parcelRate(field, uv, first, hours - cycleHours);
    return CloudPath(vec4(a * hours, b * (hours - cycleHours)), vec4(a, b));
  }
`;

const cloudSampling = /* glsl */ `
  ${cloudMotion}
  uniform sampler2D oldFlow;
  uniform vec4 oldClock;
  uniform vec3 detailHours;
  uniform highp sampler3D vapor;
  uniform sampler2D referenceClouds;
  uniform sampler2D weatherClouds;
  uniform sampler2D previousWeatherClouds;
  uniform vec3 weatherSun[3];
  uniform bool useWeather;
  uniform float weatherBlend;
  uniform sampler2D terrain;

  vec4 satelliteCloudRegion(float longitude) {
    ${CLOUD_REGIONS.map(({ west, east, longitude: center }, index) => `
      if (longitude >= ${west.toFixed(1)} && longitude < ${east.toFixed(1)}) {
        float edge = min(longitude - ${west.toFixed(1)}, ${east.toFixed(1)} - longitude);
        return vec4(smoothstep(0.0, 4.5, edge), ${center.toFixed(1)}, ${index === 2 ? '1.0' : '0.0'}, ${index.toFixed(1)});
      }
    `).join('')}
    return vec4(0.0);
  }

  // Footprint columns are angular radii across and along the solar ray.
  // The projected ellipse rotates with the Sun, including across the date line.
  mat2 solarFootprint(vec2 radii, vec3 normal) {
    float latitudeScale = max(length(normal.xz), 0.001);
    vec3 east = vec3(normal.z, 0.0, -normal.x) / latitudeScale;
    vec2 axis = vec2(dot(sunDirection, east), dot(sunDirection, cross(normal,east)));
    axis = length(axis) < 0.0001 ? vec2(1.,0.) : normalize(axis);
    vec2 toUV = vec2(1.0 / (3.14159265 * latitudeScale), 1.0 / 1.57079633);
    return mat2(vec2(-axis.y, axis.x)*toUV*radii.x, axis*toUV*radii.y);
  }

  float cloudSample(sampler2D imageMap, vec2 uv, mat2 disk) {
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    dx.x -= round(dx.x);
    dy.x -= round(dy.x);
    dx *= 0.8586;
    dy *= 0.8586;
    float screen = max(dot(dx,dx),dot(dy,dy));
    if (dot(disk[1],disk[1]) > screen) {
      // Preserve at least the screen footprint across the narrow axis.
      float widen = sqrt(max(1.0, screen / max(1e-16, dot(disk[0],disk[0]))));
      dx = disk[0] * widen;
      dy = disk[1];
    }
    return textureGrad(imageMap,uv,dx,dy).r;
  }

  float driftedCoverage(sampler2D imageMap, vec2 uv, vec4 drift, float blend, mat2 disk) {
    float a = cloudSample(imageMap, uv - drift.xy, disk);
    if (blend > 0.) a = mix(a, cloudSample(imageMap, uv - drift.zw, disk), blend);
    return a;
  }

  float weatherCoverage(vec2 uv, vec4 drift, mat2 disk) {
    float current = driftedCoverage(weatherClouds, uv, drift, cloudClock.w, disk);
    if (weatherBlend < 1.0) {
      CloudPath old = cloudDrift(oldFlow, oldClock, uv);
      current = mix(driftedCoverage(previousWeatherClouds, uv, old.shift, oldClock.w, disk), current, weatherBlend);
    }
    return current;
  }

  float weatherCoverage(vec2 uv, vec4 drift) {
    return weatherCoverage(uv, drift, mat2(0.0));
  }

  float imageToCloud(vec3 radiance, float cutoff, bool redBand) {
    vec3 sensor = pow(radiance, vec3(0.455));
    float brightness = dot(sensor, vec3(0.27, 0.55, 0.18));
    float color = max(max(sensor.r, sensor.g), sensor.b) - min(min(sensor.r, sensor.g), sensor.b);
    if (redBand) return pow(clamp((brightness - cutoff * 0.72) / (0.84 - cutoff * 0.72), 0.0, 1.0), 1.2);
    float optical = pow(clamp((brightness - cutoff) / (1.0 - cutoff), 0.0, 1.0), 1.17);
    return optical * (1.0 - smoothstep(0.08, 0.27, color));
  }

  float cloudDensity(vec2 uv, float globalCoverage, vec3 location, vec2 rate, float offsetHours) {
    #ifdef ORBIT_STARTUP
      return globalCoverage;
    #else
    // The relief and shadow passes already scale down on slow frames. Keep
    // sampling resident cloud imagery when steering trips that threshold.
    if ((lowDetail && !rideTerrain) || (useWeather && globalCoverage <= 0.10)) return globalCoverage;
    float longitude = fract(uv.x) * 360.0 - 180.0;
    float latitude = (uv.y - 0.5) * 180.0;
    vec4 region = satelliteCloudRegion(longitude);
    if (region.x == 0.0) return globalCoverage;
    float satelliteFacing = cos(radians(latitude)) * cos(radians(longitude - region.y));
    float blend = region.x * smoothstep(0.38, 0.66, satelliteFacing);
    if (blend == 0.0) return globalCoverage;
    // One atlas lookup site for both sources. Inlining the full page,
    // neighbor and parent filters for every branch is expensive on ANGLE.
    vec2 detailUV = uv;
    float observedDay = 1.0;
    if (useWeather) {
      observedDay = smoothstep(0.05, 0.27, dot(weatherSun[int(region.w)], location));
      if (observedDay == 0.0) return globalCoverage;
      // Daytime texture has its own observation time, often different from IR.
      detailUV -= rate * (detailHours[int(region.w)] + offsetHours);
    }
    vec3 lowpass;
    vec4 detailCloud = tileDetail(detailUV, 3, lowpass);
    vec4 overview = vec4(0.);
    if (!useWeather) overview = mapSample(referenceClouds, uv, 0.0);
    float available = max(overview.a, detailCloud.a);
    if (available < 0.004) return globalCoverage;
    float groundBrightness = sqrt(dot(mapSample(terrain, uv, 0.0).rgb, vec3(0.25, 0.59, 0.16)));
    float cutoff = mix(0.23, 0.48, smoothstep(0.24, 0.71, groundBrightness));
    if (useWeather) {
      bool redBand = region.z > 0.5;
      float fine = imageToCloud(detailCloud.rgb, cutoff, redBand) - imageToCloud(lowpass, cutoff, redBand);
      // The global observation supplies the cloud field. Close imagery adds local texture.
      float strength = smoothstep(0.10, 0.38, globalCoverage);
      return clamp(globalCoverage + fine * strength * blend * observedDay * detailCloud.a * 1.36, 0.0, 1.0);
    }
    vec3 sourceRGB = mix(overview.rgb, detailCloud.rgb, detailCloud.a);
    float detail = imageToCloud(sourceRGB, cutoff, region.z > 0.5);
    return mix(globalCoverage, detail, available * blend);
    #endif
  }

  // Subpixel relief moves with the cloud field, including at the date line.
  float billows(vec3 n) {
    vec3 point = n * (6378.137 / (64.0 * 13.5));
    float broad = texture(vapor, point).r - 0.5;
    point = point.zxy * 2.61 + broad * 0.014;
    float middle = texture(vapor, point).r - 0.5;
    if (lowDetail) return broad * 0.61 + middle * 0.38;
    point = point.zxy * 2.73 + middle * 0.012;
    float fine = texture(vapor, point).r - 0.5;
    return broad * 0.55 + middle * 0.38 + fine * 0.25;
  }

  float waterContent(float coverage) {
    return smoothstep(0.18, 1.0, coverage * coverage * coverage);
  }
  // The visible layer and its projection share the same advected parcel,
  // regional detail, opacity law and crossfade between successive scans.
  vec3 cloudParcel(vec2 uv) {
    vec2 angles = (uv - 0.5) * vec2(6.28318530718, 3.14159265359);
    return vec3(cos(angles.y) * cos(angles.x), sin(angles.y), -cos(angles.y) * sin(angles.x));
  }

  struct CloudField {
    vec3 parcel;
    vec3 nextParcel;
    float structure;
    float detailed;
    float density;
    float mass;
  };

  CloudField cloudField(vec2 uv, vec3 normal, CloudPath flow, float observed, float detail) {
    vec3 parcel = cloudParcel(uv - flow.shift.xy);
    vec3 nextParcel = parcel;
    float detailed = observed;
    float structure = 0.0;
    if (detail > 0.0) {
      // Uniform trip count. Evaluate the same filter for the second
      // advection cycle only while blending across the cycle boundary.
      int cycles = cloudClock.w > 0. ? 2 : 1;
      for (int i = 0; i < cycles; ++i) {
        vec2 rate = i == 0 ? flow.rate.xy : flow.rate.zw;
        float offset = i == 0 ? cloudClock.z : cloudClock.z - cycleHours;
        float sampleDensity = cloudDensity(uv, observed, normal, rate, offset);
        if (i == 0) {
          detailed = sampleDensity;
          structure = billows(parcel);
        } else {
          nextParcel = cloudParcel(uv - flow.shift.zw);
          detailed = mix(detailed, sampleDensity, cloudClock.w);
          structure = mix(structure, billows(nextParcel), cloudClock.w);
        }
      }
      structure *= detail;
      detailed = mix(observed, detailed, detail);
    }
    float humidity = smoothstep(0.10, 0.73, observed);
    float density = clamp(detailed + structure * humidity * 0.23, 0.0, 1.0);
    return CloudField(parcel, nextParcel, structure, detailed, density, waterContent(density));
  }

  float opticalThickness(float mass, float density) {
    return 2.25 * mass + 0.12 * density;
  }

  // Three samples through the advected footprint, separated by 3.8 km
  // vertically. The IR proxy supplies density, not measured altitudes. Thin
  // clouds favor the lower slab and deep systems reach the upper one.
  // The middle sample is also the single-layer fallback.
  uniform float cloudDepth;
  struct CloudColumn {
    float coverage;
    float tau;
    float top;
    float resolved;
  };

  CloudColumn traceCloud(vec2 uv, vec4 drift, vec3 n, vec3 ray, mat2 disk) {
    float center = weatherCoverage(uv, drift, disk);
    float base = opticalThickness(waterContent(center), center);
    #ifdef ORBIT_STARTUP
      return CloudColumn(center, base, 7.0, 0.0);
    #else
    float mu = clamp(dot(n, ray), 0.0, 1.0);
    float pixels = (3.8 / 6378.137) * sqrt(1.0 - mu * mu) /
      max(1e-7, length(fwidth(n)) * max(mu, 0.08));
    // Fade out before grazing the inner layer or reaching a subpixel
    // separation. No additional weather or regional fetches on the fast path.
    float amount = cloudDepth * smoothstep(0.35, 1.6, pixels) * smoothstep(0.065, 0.20, mu);
    if (amount <= 0.0) return CloudColumn(center, base, 7.0, 0.0);
    vec3 east = vec3(n.z, 0.0, -n.x) / max(0.001, length(n.xz));
    vec2 tangent = vec2(dot(ray, east) / max(0.04, length(n.xz)), 2.0 * dot(ray, cross(n, east)));
    vec2 offset = tangent * ((3.8 / 40075.0) / mu);
    // Filter across each slice in the ray direction. Keep the original
    // cross-ray footprint (including the solar disk for projected shadows).
    if (dot(offset, offset) > dot(disk[1], disk[1])) {
      disk[1] = offset;
      disk[0] = normalize(vec2(-offset.y, offset.x)) * max(1e-8, length(disk[0]));
    }
    float below = weatherCoverage(uv - offset, drift, disk);
    float above = weatherCoverage(uv + offset, drift, disk);
    vec3 cover = vec3(below, center, above);
    vec3 deep = smoothstep(vec3(0.50), vec3(0.98), cover);
    // Weights sum to one for an overhead ray through a uniform column.
    vec3 weights = vec3(0.72 - 0.51 * deep.x, 0.28 + 0.10 * deep.y, 0.41 * deep.z);
    vec3 layers = weights * vec3(opticalThickness(waterContent(below), below), base,
                                 opticalThickness(waterContent(above), above));
    float total = dot(layers, vec3(1.0));
    if (total <= 0.0001) return CloudColumn(center, base, 7.0, 0.0);
    // Integrate extinction additively. For lighting, the upper layers hide
    // successively more of the lower ones as the sightline becomes oblique.
    vec3 visible = 1.0 - exp(-layers / max(0.32, mu));
    visible.xy *= vec2((1.0 - visible.y) * (1.0 - visible.z), 1.0 - visible.z);
    visible /= max(1e-6, dot(visible, vec3(1.0)));
    return CloudColumn(mix(center, dot(cover, visible), amount), mix(base, total, amount),
                       7.0 + 3.8 * (visible.z - visible.x), amount);
    #endif
  }

  float cloudThickness(CloudColumn column, CloudField field) {
    float value = opticalThickness(field.mass, field.density);
    if (column.resolved <= 0.) return value;
    // Pay for the regional imagery and 3D billow texture only once.
    float baseline = opticalThickness(waterContent(column.coverage), column.coverage);
    return max(0.0, column.tau + (value - baseline) * min(1.0, column.tau / max(0.01, baseline)));
  }
`;

// The displayed cloud deck is a scaled ellipsoid. Trace in coordinates
// where the ellipsoid is spherical, then map the hit back to geodetic UVs.
const cloudShadow = /* glsl */ `
  uniform bool cloudShadows;
  float solarTransmission(vec3 ground, float sun, float height) {
    if (!cloudShadows || sun <= 0.0) return 1.0;
    const vec3 scale = vec3(1.0, ${1/POLAR_RATIO}, 1.0);
    float groundRadius = 1.0 + height / 6378.137;
    float delta = ${CLOUD_RADIUS*CLOUD_RADIUS} - groundRadius*groundRadius;
    if (delta <= 0.) return 1.;
    vec3 p = normalize(ground * scale) * groundRadius;
    vec3 ray = sunDirection * scale;
    float b = dot(p, ray);
    // Positive quadratic root in rationalized form. At grazing incidence
    // curvature limits the shadow length without clipping its motion.
    float distanceToCloud = delta / (b + sqrt(b*b + dot(ray,ray)*delta));
    vec3 hit = (p + distanceToCloud * ray) * scale;
    vec3 normal = normalize(hit);
    vec2 uv = mapCoordinates(normal);
    float mu = max(dot(normal, sunDirection), 0.01);
    CloudPath flow = cloudDrift(cloudFlow, cloudClock, uv);

    // The Sun subtends a disk. The footprint of that disk on the cloud
    // sheet stretches along the solar bearing as the Sun approaches the
    // horizon. Let the mip chain filter this footprint without extra rays.
    float radius = 0.00465 * distanceToCloud;
    float spread = radius / mu;
    vec2 footprint = vec2(radius, spread);
    CloudColumn column = traceCloud(uv, flow.shift, normal, sunDirection, solarFootprint(footprint, normal));
    float observed = column.coverage;
    if (observed <= 0.04) return 1.0;
    float detail = lowDetail ? 0.0 : 1.0 - smoothstep(0.00020, 0.0009, spread);
    CloudField field = cloudField(uv, normal, flow, observed, detail);
    float tau = cloudThickness(column, field);
    // Extinction of the direct beam increases along a slant path. Leave
    // diffuse skylight, emissive windows and nighttime lights independent.
    float loss = (1.0 - exp(-tau / max(mu, 0.13))) * smoothstep(0.04, 0.30, observed);
    return 1.0 - loss;
  }
`;

// Evaluate the same sunlight over a 4 km square at a site. A small linear
// texture lets all the buildings, trees and ground share one weather lookup.
function siteSunlight(renderer, uniforms) {
  let target, quad, lastSite, lastUpdate = -Infinity;
  const camera = new THREE.Camera();
  const center = new THREE.Vector3(), east = new THREE.Vector3(), south = new THREE.Vector3();
  const up = new THREE.Vector3(0,1,0);
  return (site, now) => {
    if (!uniforms.cloudShadows.value || site.normal.dot(uniforms.sunDirection.value)<=0) {
      lastSite = null;
      return null;
    }
    if (!target) {
      target = new THREE.WebGLRenderTarget(64,64,{depthBuffer:false});
      quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2), new THREE.ShaderMaterial({
        uniforms: {...uniforms, centerPoint:{value:center}, eastStep:{value:east}, southStep:{value:south}},
        vertexShader: `
          uniform vec3 centerPoint, eastStep, southStep;
          varying vec3 surface;
          void main() {
            surface = centerPoint + eastStep * position.x + southStep * position.y;
            gl_Position = vec4(position.xy,0.,1.);
          }`,
        fragmentShader: `
          ${geography}
          ${terrainSampling}
          ${cloudSampling}
          ${cloudShadow}
          void main() {
            float light = solarTransmission(surface,dot(globeNormal(surface),sunDirection),0.);
            gl_FragColor = vec4(light, light, light, 1.);
          }`,
        depthTest:false,depthWrite:false
      }));
      quad.frustumCulled=false;
    }
    const clock = uniforms.cloudClock.value;
    const interval = clock.z || clock.w || uniforms.weatherBlend.value<1 ? 0 : 80;
    if (lastSite!==site || now-lastUpdate>=interval) {
      center.copy(site.point);
      east.crossVectors(up,site.normal).normalize().multiplyScalar(2000/6378137);
      south.crossVectors(east,site.normal);
      const prior = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      try { renderer.render(quad,camera); }
      finally { renderer.setRenderTarget(prior); }
      lastSite=site;
      lastUpdate=now;
    }
    return target.texture;
  };
}

// Keep the same dim nightside baseline in the main view and in reflections.
const nightSurface = /* glsl */ `
  vec3 nightSurface(vec3 albedo) {
    return vec3(0.0007, 0.0018, 0.005) + albedo * vec3(0.026, 0.047, 0.10);
  }
`;

// A polished shell can see Earth outside the view frustum. Intersect the
// reflected ray with the globe and sample the existing overview textures.
// No extra camera, cube render, or tile requests are needed.
function reflectEarth(material, eye, maps, finish) {
  const cells = finish === 'cells' || finish === 'starlink';
  const chrome = finish === 'chrome';
  // Keep shader variants separate when materials share the same GLTF inputs.
  material.customProgramCacheKey = () => 'orbital-reflection-' + finish;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      orbitEye: { value: eye }, orbitSun: maps.sunDirection,
      orbitLand: maps.terrain, orbitClouds: maps.weatherClouds, orbitCities: maps.cityLights,
      cloudFlow: maps.cloudFlow, cloudClock: maps.cloudClock,
    });
    if (finish === 'starlink') {
      shader.vertexShader = 'varying vec2 sheet;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n sheet = position.xz;');
      shader.fragmentShader = 'varying vec2 sheet;\n' + shader.fragmentShader.replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec2 lines = sheet * vec2(110.0, 245.0);
        vec2 width = max(fwidth(lines), vec2(0.001));
        vec2 trace = (1.0 - smoothstep(vec2(0.0), width, abs(fract(lines) - 0.5)))
          * (1.0 - smoothstep(vec2(0.18), vec2(0.56), width));
        diffuseColor.rgb += vec3(0.033, 0.046, 0.071) * max(trace.x, 0.58 * trace.y);
      `);
    }
    shader.fragmentShader = /* glsl */ `
      uniform vec3 orbitEye, orbitSun;
      uniform sampler2D orbitLand, orbitClouds, orbitCities;
      ${nightSurface}
      ${cloudMotion}
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
      vec3 ray = normalize((vec4(reflect(-geometryViewDir, normal), 0.0) * viewMatrix).xyz);
      float along = -dot(orbitEye, ray);
      float disc = along * along + 1.0 - dot(orbitEye, orbitEye);
      float blur = ${chrome ? '0.0' : 'material.roughness * material.roughness'};
      float edge = 0.012 + 0.75 * blur;
      float coverage = step(0.0, along) * smoothstep(-edge, edge, disc);
      if (coverage > 0.0) {
        float mu = sqrt(max(disc, 0.0));
        vec3 hit = normalize(orbitEye + ray * (along - mu));
        vec2 coords = 0.5 + vec2(atan(-hit.z, hit.x) / 6.2831853, asin(clamp(hit.y, -1.0, 1.0)) / 3.14159265);
        float daylight = dot(hit, orbitSun);
        float mip = min(5.0, blur * 26.0);
        vec4 drift = cloudDrift(cloudFlow, cloudClock, coords).shift;
        float cloud = textureLod(orbitClouds, coords - drift.xy, 3.5 + mip).r;
        if (cloudClock.w > 0.) {
          cloud = mix(cloud, textureLod(orbitClouds, coords - drift.zw, 3.5 + mip).r, cloudClock.w);
        }
        vec3 ground = textureLod(orbitLand, coords, 3.0 + mip).rgb;
        vec3 blue = mix(ground + vec3(0.006, 0.035, 0.085), vec3(0.78, 0.87, 1.0), cloud * cloud);
        float lamps = textureLod(orbitCities, coords, 2.0 + mip).r;
        // Reflections see only the broad radiance field, with a small
        // scattered component remaining under overcast.
        float transmission = exp(-8.0 * cloud * cloud * cloud / max(0.28, mu));
        vec3 city = vec3(1.0, 0.49, 0.16) * lamps * lamps * mix(0.035, 1.0, transmission);
        vec3 lit = blue * (0.14 + max(0.0, daylight)) + vec3(0.13, 0.48, 1.0) * exp(-9.0 * mu);
        vec3 earth = mix(nightSurface(ground) + city, lit, smoothstep(-0.12, 0.09, daylight));
        float grazing = pow(1.0 - clamp(abs(dot(geometryViewDir, normal)), 0.0, 1.0), 5.0);
        ${chrome ? 'outgoingLight += coverage * earth * 0.84;' : cells ? `
          // Dielectric cover glass catches a blue limb at grazing incidence.
          vec3 coat = mix(vec3(0.055, 0.094, 0.17), vec3(0.71, 0.83, 0.99), grazing);
          outgoingLight += coverage * earth * coat;
        ` : `
          vec3 metal = mix(diffuseColor.rgb, vec3(1.0), 0.13 + 0.76 * grazing);
          outgoingLight += coverage * earth * metal * (0.47 - 0.28 * blur);
        `}
      }
      #include <opaque_fragment>
    `);
  };
}

const groundFragment = /* glsl */ `
  ${nightSurface}
  ${geography}
  ${terrainSampling}
  ${cloudSampling}
  ${cloudShadow}
  ${reliefLighting}
  uniform sampler2D cityLights;
  uniform sampler2D ocean;

  // A patch of sea glitters where facets tilted toward the half-vector
  // reflect the solar disk into the camera. Vary the slope distribution in
  // Earth coordinates so the streaks stay anchored as the camera moves.
  float sunGlitter(vec3 n, vec3 view, float mu, float sunlight, float footprint) {
    vec3 h = sunDirection + view;
    float len2 = dot(h, h);
    if (len2 < 0.00001) return 0.0;
    h *= inversesqrt(len2);
    float up = dot(n, h);
    if (up < 0.88) return 0.0;
    vec3 east = normalize(vec3(n.z, 0.00001, -n.x));
    vec3 north = cross(n, east);
    vec2 slope = vec2(dot(h, east), dot(h, north)) / up;
    float swell = textureLod(vapor, n * 0.79, 0.0).r;
    vec3 waveCoord = n * 9.0 + east * (swell * 0.08);
    float chop = textureLod(vapor, waveCoord, max(0.0, log2(max(0.001, footprint * 576.0)))).r;
    float variance = 0.004 + 0.014 * swell + 0.009 * chop;
    float q = (square(slope.x) * 0.78 + square(slope.y) * 1.30) / variance;
    if (q > 28.0) return 0.0;
    // Subtle bands of rougher sea break up the bright center. Mipmap the
    // narrow ripples by projected footprint so they fade before they shimmer.
    vec3 streaks = n * vec3(56.0, 165.0, 56.0) + north * (chop * 0.17);
    float ripple = textureLod(vapor, streaks, max(0.0, log2(max(0.001, footprint * 8300.0)))).r;
    float facets = (exp(-q) + 0.064 * exp(-q * 0.24)) / variance;
    float cosine = clamp(dot(view, h), 0.0, 1.0);
    float fresnel = 0.021 + 0.979 * pow(1.0 - cosine, 5.0);
    float visibility = smoothstep(0.0, 0.15, sunlight) * smoothstep(0.0, 0.09, mu);
    return facets * fresnel * visibility * (0.14 + 0.11 * chop + 0.15 * ripple) / max(0.21, mu);
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec3 geographic = globeNormal(surface);
    vec3 normal = geographic;
    // MSAA can evaluate varyings just outside a coastal triangle. Clamp
    // extrapolated negative heights before the atmospheric horizon sqrt.
    float altitude = max(0.0, landHeight);
    vec3 view = normalize(cameraPosition - surface);
    vec2 uv = mapCoordinates(geographic);
    float water = mapSample(ocean, uv, 0.0).r;
    float footprint = length(fwidth(geographic));
    float sunlight = dot(normal, sunDirection);
    vec3 albedo = mapSample(terrain, uv, 0.0).rgb;
    float night = 1.0 - smoothstep(-0.14, -0.018, sunlight);
    float city = 0., halo = 0.;
    if (night > 0.0) {
      vec4 detail = tileDetail(uv, 1);
      float fallback = max(0.0, mapSample(cityLights, uv, 0.0).r - 0.024);
      float core = clamp(detail.r + 0.21 * (detail.r - detail.g), 0.0, 1.0);
      city = mix(fallback * 0.73, core, detail.a);
      halo = mix(fallback * 0.55, detail.g, detail.a);
    }
    // Day albedo and high-contrast city lighting share one Sentinel
    // filter, including in twilight where both consumers need its result.
    vec3 sentinelSmooth = vec3(0.);
    vec4 sentinel = vec4(0.);
    if (sunlight > -0.035 || (!lowDetail && city > 0.20))
      sentinel = tileDetail(uv, 2, sentinelSmooth);
    if (sunlight > -0.035) {
      vec4 detail = tileDetail(uv, 0);
      albedo = mix(albedo, detail.rgb, detail.a);
      float usable = smoothstep(0.001, 0.016, max(max(sentinel.r, sentinel.g), sentinel.b));
      float land = 1.0 - smoothstep(0.60, 0.94, water);
      vec3 contrast = clamp((sentinel.rgb + 0.026) / (sentinelSmooth + 0.026), vec3(0.51), vec3(1.92));
      // In flight, use one color reference across the whole view. Sentinel
      // scenes may differ greatly in exposure and season from Blue Marble.
      // Transfer their local detail without painting a new color per tile.
      // Let the color of the native mosaic take over from the low-res
      // reference as the camera descends into a small patch of ground.
      float closeUp = 1.0 - smoothstep(0.004, 0.042, length(cameraPosition - surface));
      vec3 finer = rideTerrain ? albedo * mix(vec3(1.0), contrast, 1.08)
        : mix(albedo * contrast, sentinel.rgb * vec3(1.10, 1.12, 1.10), mix(0.30, 0.88, closeUp));
      // The static Sentinel mosaic occasionally contains white cloud
      // banks. Where the independent terrain image shows dark lowland,
      // fall back to it beneath the moving weather. Keep snow, bright
      // landscapes and individual buildings out of this correction.
      float bank = min(sentinelSmooth.r, min(sentinelSmooth.g, sentinelSmooth.b));
      float clearLand = 1.0 - smoothstep(0.08, 0.23, max(albedo.r, max(albedo.g, albedo.b)));
      float warm = (1.0 - smoothstep(0.52, 0.82, abs(normal.y))) *
        (1.0 - smoothstep(2.8, 4.1, altitude + 3.0 * abs(normal.y)));
      // Blend by neighborhood, never by a hard per-pixel white cutoff
      // which would leave bright contours around each cloud.
      float residual = smoothstep(0.032, 0.155, bank) * clearLand * warm;
      if (residual > 0.0) {
        residual *= 1.0 - smoothstep(0.05, 0.31, textureLod(cityLights, uv, 0.0).r);
        finer = mix(finer, albedo, residual);
      }
      albedo = mix(albedo, finer, sentinel.a * usable * land);
    }
    float day = smoothstep(-0.065, 0.075, sunlight);
    float facing = max(dot(view, normal), 0.0);
    float sunward = -dot(view, sunDirection);
    vec3 color = nightSurface(albedo);
    if (day > 0.001) {
      #ifdef ORBIT_STARTUP
        vec2 light = vec2(sunlight, 1.0);
      #else
        vec2 light = terrainLight(geographic, sunlight, water, footprint);
      #endif
      float transmission = solarTransmission(surface, sunlight, altitude);
      float beam = pow(max(light.x, 0.0), 0.72) * transmission;
      vec3 direct = solarBeam(altitude, sunlight);
      vec3 sea = vec3(0.001, 0.014, 0.040) + albedo * vec3(0.45, 0.66, 0.76);
      vec3 diffuse = mix(albedo * 1.28, sea, water);
      color += diffuse * (vec3(0.058, 0.103, 0.185) * day * light.y + direct * beam * 1.47);
      if (water > 0.01 && sunlight > 0.0 && transmission > 0.001) {
        float glint = sunGlitter(normal, view, facing, sunlight, footprint);
        color += direct * glint * water * transmission;
      }
    }
    if (night > 0.0) {
      float emission = city * (0.16 + city * (0.52 + city));
      if (!lowDetail && city > 0.20) {
        // Bright VIIRS districts can saturate. Use local Sentinel-2
        // contrast to vary existing light, never to add new lit areas.
        vec3 weights = vec3(0.24, 0.64, 0.12);
        float ratio = (dot(sentinel.rgb, weights) + 0.006) / (dot(sentinelSmooth, weights) + 0.006);
        float contrast = clamp((ratio - 0.58) * 1.26, 0.038, 1.68);
        emission *= mix(1.0, contrast, sentinel.a * smoothstep(0.20, 0.65, city));
      }
      vec3 bulbs = mix(vec3(1.0, 0.36, 0.085), vec3(1.0, 0.81, 0.61), smoothstep(0.18, 1.85, emission));
      // Apply extinction once, at the cloud intersected by the camera ray.
      // The vertical column over the light can be several km away from it.
      color += (bulbs * emission + vec3(1.0, 0.355, 0.084) * halo * 0.074) * night;
    }

    color = throughAir(color, facing, sunlight, sunward, altitude);
    gl_FragColor = vec4(expose(color), 1.0);
    #include <colorspace_fragment>
  }
`;

const cloudFragment = /* glsl */ `
  uniform float deckVisibility;
  ${geography}
  ${terrainSampling}
  ${cloudSampling}
  uniform sampler2D cityLights;

  // Scattered light belongs to the cloud, not the road pattern behind
  // it. Integrate the static night overview on a kilometre scale, across
  // tile boundaries. Broaden the footprint as the column thickens.
  float scatteredCities(vec2 uv, vec3 normal, float depth, float footprint) {
    float width = smoothstep(0.0, 7.0, depth);
    float radius = mix(5.0, 13.0, width) / 40075.0;
    vec2 delta = vec2(1.0 / max(0.28, length(normal.xz)), 2.0) * radius;
    float lod = max(0.15 + 0.85 * width, log2(max(1.0, footprint)));
    vec2 across = vec2(delta.x, -delta.y);
    float sum = textureLod(cityLights, uv + delta, lod).r + textureLod(cityLights, uv - delta, lod).r
              + textureLod(cityLights, uv + across, lod).r + textureLod(cityLights, uv - across, lod).r;
    float local = max(0.0, 0.25 * sum - 0.024);
    // Some light escapes upward after scattering. Very deep systems
    // increasingly return it toward the ground instead.
    return local * local * 0.27 / (1.0 + 0.086 * depth * depth);
  }

  float vaporSlope(vec3 n) {
    vec3 shift = (sunDirection - n * dot(n, sunDirection)) * (3.8 / 6378.137);
    vec3 point = n * (6378.137 / (64.0 * 13.5));
    vec3 step3 = shift * (6378.137 / (64.0 * 13.5));
    float broad = texture(vapor, point - step3).r - texture(vapor, point + step3).r;
    float fine = texture(vapor, (point - step3 * 0.48).zxy * 2.61).r
      - texture(vapor, (point + step3 * 0.48).zxy * 2.61).r;
    return 0.46 * broad + 0.30 * fine;
  }

  // Estimate relief over a physical distance instead of differencing screen
  // pixels. The solar-facing slope stays continuous as the camera moves.
  float cloudSlope(vec3 normal, vec3 parcel, vec3 nextParcel, vec2 uv, float facing, vec4 drift) {
    if (facing <= 0.08) return 0.0;
    vec2 delta = solarOffset(normal, 3.8);
    float towards = weatherCoverage(uv + delta, drift);
    float away = weatherCoverage(uv - delta, drift);
    float relief = (away - towards) * 1.07;
    if (lowDetail) return clamp(relief, -0.47, 0.47) * smoothstep(0.08, 0.42, facing);
    float vaporRelief = vaporSlope(parcel);
    if (cloudClock.w > 0.) vaporRelief = mix(vaporRelief, vaporSlope(nextParcel), cloudClock.w);
    relief += vaporRelief;
    return clamp(relief, -0.47, 0.47) * smoothstep(0.08, 0.42, facing);
  }

  void main() {
    #include <logdepthbuf_fragment>
    vec3 normal = globeNormal(surface);
    vec3 view = normalize(cameraPosition - surface);
    float facing = max(dot(normal, view), 0.0);
    float sun = dot(normal, sunDirection);
    float sunward = -dot(view, sunDirection);
    vec2 uv = mapCoordinates(normal);
    CloudPath flow = cloudDrift(cloudFlow, cloudClock, uv);
    vec4 drift = flow.shift;
    CloudColumn column = traceCloud(uv, drift, normal, view, mat2(0.0));
    float observed = column.coverage;
    float footprint = length(fwidth(normal)) * float(textureSize(cityLights, 0).x) / 6.2831853;
    // The opacity mask is exactly zero in clear sky. Reject these fragments
    // before sampling the regional atlas and the cloud relief volume.
    if (observed <= 0.04) discard;
    CloudField field = cloudField(uv, normal, flow, observed, smoothstep(0.045, 0.38, facing));
    float density = field.density;
    float mass = field.mass;
    float structure = field.structure;
    float humidity = smoothstep(0.10, 0.73, observed);
    float height = clamp(2.0 + 9.5 * mass + humidity * (structure * 2.4 + (field.detailed - observed) * 2.1), 1.0, 12.0);
    height = mix(height, column.top + structure * 1.2, column.resolved);
    float day = smoothstep(-0.086, 0.085, sun);
    float night = 1.0 - day;
    float thickness = cloudThickness(column, field);
    // IR contrast is a proxy. Use the resolved column for extinction and
    // limit procedural variation so billows cannot open holes in overcast.
    // Direct night lights disappear faster than diffuse daylight contrast.
    float vertical = 3.4 * observed * observed * observed + 2.8 * mix(column.tau, thickness, 0.20);
    float opticalDepth = mix(thickness / max(0.42, sqrt(facing)), vertical / max(0.22, facing), night);
    float opacity = (1.0 - exp(-opticalDepth)) * smoothstep(0.04, 0.30, observed)
      * smoothstep(0.0, 0.074, facing);
    if (opacity < 0.005) discard;
    float slope = cloudSlope(normal, field.parcel, field.nextParcel, uv, facing, drift);
    float sunlight = max(0.0, sun + slope);
    float forward = pow(max(sunward, 0.0), 9.0);

    // The tops of dense systems catch the sun first. The lee sides are lit by skylight.
    vec2 stepToSun = solarOffset(normal, 6.5 / max(0.32, sun));
    float upSun = waterContent(weatherCoverage(uv + stepToSun, drift));
    float shadow = smoothstep(-0.03, 0.53, upSun - mass) * (1.0 - 0.65 * max(0.0, sun));
    float edge = clamp(0.48 + (density - observed) * 2.15 + structure, 0.0, 1.0);
    float beam = (0.04 + sunlight * 1.14) * (1.0 - 0.81 * shadow) * (0.45 + 0.95 * edge);
    float direct = smoothstep(-0.06, 0.11, sun);
    vec3 tint = solarBeam(height, sun);
    vec3 ambient = vec3(0.055, 0.122, 0.25) * (0.42 + 0.74 * edge + 0.26 * mass);
    vec3 color = ambient * day + tint * direct * beam * (0.94 + 1.36 * mass + forward * 0.53);
    color += tint * exp(-square((sun - 0.030) / 0.088)) * max(0.0, slope + 0.064)
      * (0.6 + mass) * (0.6 + forward * 2.0) * (1.0 - shadow);
    if (night > 0.0) {
      float glow = scatteredCities(uv, normal, vertical, footprint);
      float lamps = 1.0 - smoothstep(-0.14, -0.018, sun);
      color += night * vec3(0.0038, 0.0075, 0.016) * max(0.12, 0.26 + edge * 1.35 + slope);
      color += lamps * vec3(1.0, 0.52, 0.22) * glow;
    }
    color = throughAir(color, facing, sun, sunward, height);
    gl_FragColor = vec4(expose(color), deckVisibility * opacity);
    #include <colorspace_fragment>
  }
`;

// Both the sky and the Moon are seen through the same sliver of air at
// Earth's limb. Stop at the visible surface if it is in front of Earth.
const skyPath = /* glsl */ `
  ${geography}

  uniform sampler2D glowColumns;
  const float glowTop = ${glowGrid.top.toFixed(1)};
  const float rows = ${glowGrid.steps.toFixed(1)};
  const float levels = ${glowGrid.levels.toFixed(1)};
  const vec2 gridSize = vec2(glowTop+1.,rows+1.+levels);

  vec4 glowLookup(float h, float row) {
    return textureLod(glowColumns,(vec2(h,row)+.5)/gridSize,0.).rgba;
  }
  vec3 spaceColor(vec3 ray, vec3 color, float distanceToSurface) {
    const vec3 scale = vec3(1.0, 1.003364, 1.0);
    vec3 eye = cameraPosition * scale * 6378.137;
    vec3 path = normalize(ray * scale);
    vec3 sun = normalize(sunDirection * scale);
    float start = dot(eye, path);
    vec3 nearest = eye - path * start;
    float radius = length(nearest);
    float h = max(0.,radius-6378.137);
    float pixelKm = length(vec2(dFdx(radius),dFdy(radius)));
    float eyeH = length(eye) - 6378.137;
    if (h < glowTop && (start < 0. || eyeH < glowTop)
        && start + distanceToSurface * length(ray * scale) * 6378.137 > 0.) {
      float axialSun = dot(nearest,sun), cosine = dot(path,sun);
      vec3 transmission = vec3(1.);
      // The scattering atmosphere ends at 100 km. Only emissions extend
      // higher, so rays through the red layer never pay for 16 extra steps.
      if (h < 100. && (start < 0. || eyeH < 100.)) {
        float span = sqrt(max(0.,square(6478.137)-square(radius)));
        float first = max(start,-span);
        if (start <= -span && axialSun+span*abs(cosine) < -0.185*6478.137) {
          // The full chord is in shadow. Attenuate far-side light using
          // the existing half-chord extinction table, with no solar march.
          transmission = exp(-2.*extinction(columnsAt(h,0.,horizonCosine(h))));
          color *= transmission;
        } else {
          color = integrateAir(radius,axialSun,cosine,first,span,16,color,transmission);
        }
      }
      if (axialSun < 2400.) {
        if(start<0.)color+=curtains(nearest,-path,radius,0.,-start);
        color+=transmission*curtains(nearest,path,radius,max(0.,start),2500.+max(0.,start));
        if (radius < 6378.137 && start >= 0.) {
          // Outward rays can only encounter emission above the observer.
          color += transmission * slantGlow(eye,path,eyeH,radius,true);
        } else {
          float lod=clamp(log2(max(1.,pixelKm)),0.,levels);
          vec4 full = glowLookup(h,rows+lod);
          vec4 visible = full;
          if (eyeH < glowTop) {
            vec4 part=glowLookup(h,min(rows,abs(start)/${glowGrid.step.toFixed(1)}));
            // At orbital distances a pixel can subtend the entire layer.
            // Preserve prefiltering for layers wholly below the observer.
            visible = mix(part,full,smoothstep(vec4(102.,107.,113.,380.),vec4(109.,114.,120.,416.),vec4(eyeH)));
          }
          vec3 low=path*sqrt(max(0.,square(6472.137)-square(radius)));
          vec3 high=path*sqrt(max(0.,square(6628.137)-square(radius)));
          if(start<0.)color+=nightEmission(visible,normalize(nearest-low),normalize(nearest-high));
          vec4 farColumn=start<0.?full:max(vec4(0.),full-visible);
          color+=transmission*nightEmission(farColumn,normalize(nearest+low),normalize(nearest+high));
        }
      }
    }
    color += glare(length(ray - sunDirection));
    return expose(color) + vec3(0.0003, 0.00062, 0.0022);
  }
`;

const atmosphereFragment = /* glsl */ `
  ${skyPath}
  void main() {
    vec3 ray = normalize(surface - cameraPosition);
    float disk = 1.0 - smoothstep(0.0041, 0.0053, length(ray - sunDirection));
    gl_FragColor = vec4(spaceColor(ray, vec3(disk * 22.0), 360.0), 1.0);
    #include <colorspace_fragment>
  }
`;

// A tiny periodic volume shared by all octaves. Let the GPU filter it in the
// distance so subpixel wisps stay stable in motion.
function vaporTexture() {
  const side = 64;
  const pixels = new Uint8Array(side ** 3);
  let seed = 5341;
  for (let index = 0; index < pixels.length; index++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    pixels[index] = seed >>> 24;
  }
  const texture = new THREE.Data3DTexture(pixels, side, side, side);
  texture.format = THREE.RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = texture.needsUpdate = true;
  return texture;
}

function globeLayer(scene, geometry, materials, fragmentShader, altitude, options = {}) {
  const material = new THREE.ShaderMaterial({ vertexShader: globeVertex, fragmentShader, uniforms: materials, ...options });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.scale.set(altitude, altitude * POLAR_RATIO, altitude);
  scene.add(mesh);
  return mesh;
}

async function loadOutlines(scene, uniforms, geographyData) {
  const response = await fetch(`${ASSETS}earth-boundaries.json`,{priority:'low'});
  if (!response.ok) return;
  const { countries, states } = await response.json();
  geographyData.boundaries = { countries, states };
  const radians = Math.PI / 1800000;
  function position(lon, lat) {
    const latitude = lat * radians;
    const longitude = lon * radians;
    const ring = Math.cos(latitude);
    return [ring * Math.cos(longitude), Math.sin(latitude), -ring * Math.sin(longitude)];
  }
  // Allocate the final buffers once. Avoid large JS arrays and an
  // extra typed-array copy while the renderer is compiling.
  let vertices=0;
  for(const lines of [countries,states])for(const line of lines)vertices+=Math.max(0,line.length-2);
  const positions = new Float32Array(vertices*3);
  const strengths = new Float32Array(vertices);
  let cursor=0;
  for (const [lines, strength] of [[countries, 1.0], [states, 0.72]]) {
    for (const line of lines) {
      let previous = position(line[0], line[1]);
      for (let i = 2; i < line.length; i += 2) {
        const next = position(line[i], line[i + 1]);
        positions.set(previous,3*cursor);
        positions.set(next,3*cursor+3);
        strengths[cursor++]=strength;
        strengths[cursor++]=strength;
        previous = next;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('strength', new THREE.BufferAttribute(strengths, 1));
  const material = new THREE.ShaderMaterial({
    // Drape the outlines over the same geodetic surface. The fragment's
    // nearSide mask hides the back of the globe and the grazing horizon.
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform sampler2D reliefWorld;
      uniform float reliefGain;
      attribute float strength;
      varying float weight;
      varying vec3 surface;
      void main() {
        vec2 uv = vec2(0.5 + atan(-position.z,position.x)/6.28318530718, 0.5 - asin(position.y)/3.14159265359);
        float height = textureLod(reliefWorld,uv,0.).b * reliefGain * 8.16;
        const float polar2 = ${POLAR_RATIO*POLAR_RATIO};
        surface = vec3(position.x, position.y*polar2, position.z) * inversesqrt(1. - (1. - polar2)*position.y*position.y);
        surface += position * (height / 6378.137);
        weight = strength;
        gl_Position = projectionMatrix * viewMatrix * vec4(surface,1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      ${geography}
      varying float weight;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 normal = globeNormal(surface);
        vec3 eye = cameraPosition - surface;
        float nearSide = smoothstep(0.09, 0.56, dot(normal, normalize(eye)));
        float scale = 1.0 - smoothstep(0.85, 5.5, length(eye));
        float day = smoothstep(-0.08, 0.36, dot(normal, sunDirection));
        gl_FragColor = vec4(vec3(0.73, 0.85, 0.93), nearSide * scale * mix(0.16, 0.34, day) * weight);
      }
    `,
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const borders = new THREE.LineSegments(geometry, material);
  borders.renderOrder = 3;
  scene.add(borders);
  return borders;
}

// Integrate the projected disk seen from the spacecraft. Equal areas of the
// apparent disk contribute equal irradiance to a nadir-facing surface. The
// apparent area falls as 1/r² and the sunlit fraction changes around the orbit.
export function earthshineProbe(width, height, terrain, ocean, cloudMap) {
  const east = new THREE.Vector3(), north = new THREE.Vector3(), n = new THREE.Vector3();
  const target = new THREE.Color(), color = new THREE.Color();
  const samples = 48;
  const disk = Array.from({ length: samples }, (_, i) => {
    const radius = Math.sqrt((i + 0.5) / samples);
    const angle = i * 2.39996323;
    return { radius, limb: Math.sqrt(1 - radius * radius), x: Math.cos(angle), y: Math.sin(angle) };
  });
  let last = -Infinity, sampled = -Infinity;
  function update(radial, distance, sun, now) {
    const elapsed = now - last;
    if (now - sampled >= 120 || elapsed < 0) {
      sampled = now;
      east.set(radial.z, 0, -radial.x);
      if (east.lengthSq() < 1e-10) east.set(1, 0, 0);
      east.normalize();
      north.crossVectors(radial, east);
      target.setRGB(0, 0, 0);
      const inv = 1 / Math.max(1, distance);
      for (const p of disk) {
        const s = p.radius * inv, c = Math.sqrt(1 - s * s);
        const tangent = p.radius * c - p.limb * s;
        n.copy(radial).multiplyScalar(p.limb * c + p.radius * s)
          .addScaledVector(east, p.x * tangent).addScaledVector(north, p.y * tangent);
        const day = n.dot(sun);
        if (day <= 0) continue;
        const x = Math.floor(width * (0.5 + Math.atan2(-n.z, n.x) / (2 * Math.PI))) % width;
        const y = Math.min(height - 1, Math.floor(height * (0.5 - Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)) / Math.PI)));
        const i = 4 * (y * width + x);
        const sea = ocean[i] / 255;
        const cloud = (cloudMap[i] / 255) ** 2;
        const ground = day * (1 - cloud);
        const land = ground * (1 - sea);
        const water = ground * sea;
        const white = day * cloud;
        // Approximate linear reflectance, including a cool atmospheric wash.
        target.r += land * ((terrain[i] / 255) ** 2 + 0.026) + water * 0.035 + white * 0.72;
        target.g += land * ((terrain[i + 1] / 255) ** 2 + 0.052) + water * 0.115 + white * 0.79;
        target.b += land * ((terrain[i + 2] / 255) ** 2 + 0.088) + water * 0.255 + white * 0.88;
      }
      target.multiplyScalar(4.2 * inv * inv / samples);
    }
    if (elapsed < 0 || elapsed > 1000) color.copy(target);
    else color.lerp(target, 1 - Math.exp(-elapsed / 320));
    last = now;
    return color;
  }
  return {
    update,
    reflectance(normal) {
      const x = Math.floor(width * (0.5 + Math.atan2(-normal.z, normal.x) / (2 * Math.PI))) % width;
      const y = Math.min(height - 1, Math.floor(height * (0.5 - Math.asin(normal.y) / Math.PI)));
      const k = 4 * (y * width + x);
      const cloud = cloudMap[k] / 255;
      const land = 1 - ocean[k] / 255;
      const albedo = 0.045 + land * ((terrain[k] + 2*terrain[k + 1] + terrain[k + 2]) / 1020) ** 2;
      return albedo + (0.82 - albedo) * cloud * cloud;
    },
    setClouds(map) { cloudMap = map; sampled = -Infinity; },
    reset() { last = sampled = -Infinity; },
  };
}

export async function loadEarth(scene, renderer, smallScreen, sunAt, reduced=false) {
  const textureLoader = new THREE.TextureLoader();
  const loadTexture = async file => {
    const texture = await textureLoader.loadAsync(`${ASSETS}${file}`);
    // Let the browser decode static images while the worker builds the
    // cloud raster, instead of forcing a decode during the first draw.
    await texture.image.decode?.();
    return texture;
  };
  const textureLimit = renderer.capabilities.maxTextureSize;
  const compact = smallScreen || textureLimit < 8192;
  const cloudImage = compact ? 'earth-cloud-coverage-mobile.jpg' : 'earth-cloud-coverage.jpg';
  const dayImage = compact || (navigator.deviceMemory ?? 8) < 8 ? 'earth-day-mobile.jpg' : 'earth-day.jpg';
  // A static release without reference imagery starts with a clear texture.
  // Fetch observations in the same worker we use for tracking while the
  // base images load. Defer raster assembly until the renderer is ready.
  let tracker, trackedRevision, stopTracking;
  let acquisition = !DISCONNECTED && staticSite && !releaseAssets.referenceClouds
    ? trackClouds({acquire:true}) : null;
  const [day, cityImage, cloudRaster, referenceClouds, waterImage] = await Promise.all([
    reduced ? compactDayRaster() : loadRaster(ASSETS + dayImage, textureLimit, true),
    loadTexture('earth-city-lights-mobile.jpg'),
    releaseAssets.referenceClouds ? loadRaster(ASSETS + cloudImage, textureLimit, false, reduced?2048:undefined)
      : {coverage:new Uint8Array(1),width:1,height:1,thumbnail:new Uint8Array(360*180*4)},
    releaseAssets.referenceClouds ? loadTexture('earth-weather-reference.png')
      : new THREE.DataTexture(new Uint8Array(4),1,1,THREE.RGBAFormat),
    loadTexture('earth-ocean.jpg'),
  ]).catch(error => {
    if (stopTracking) stopTracking();
    else tracker?.terminate();
    throw error;
  });
  const terrain = new THREE.Texture(day.image);
  terrain.flipY = !day.southFirst;
  terrain.needsUpdate = true;
  // These lookups only read the red channel. Preserve each source pixel
  // at the original resolution and avoid allocating three unused channels.
  const night = redChannelTexture(redPixels(cityImage.image, textureLimit));
  const terrainDetail = createTerrain(renderer, smallScreen, waterImage.image, night.image, reduced);
  const ocean = redChannelTexture(redPixels(waterImage.image, textureLimit));
  const clouds = redChannelTexture(cloudRaster);
  const earthshine = earthshineProbe(360, 180, day.thumbnail, overview(waterImage.image), cloudRaster.thumbnail);
  terrain.colorSpace = referenceClouds.colorSpace = THREE.SRGBColorSpace;
  if(!releaseAssets.referenceClouds)referenceClouds.needsUpdate=true;
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // Keep the one-time uploads in separate tasks so that input and the
  // existing sky chart can run between large textures on slower machines.
  const yieldFrame = () => globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));
  await yieldFrame();
  for (const texture of [terrain, night, clouds, referenceClouds, ocean]) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
    const start = performance.now();
    renderer.initTexture(texture);
    if (performance.now() - start > 8) await yieldFrame();
  }

  const stillFlow = new THREE.DataTexture(new Uint8Array([128, 128, 0, 0]), 1, 1);
  stillFlow.needsUpdate = true;
  const columns = atmosphereColumns();
  const opticalDepth = new THREE.DataTexture(Uint16Array.from(columns.data, THREE.DataUtils.toHalfFloat),
    columns.width, columns.height, THREE.RGBAFormat, THREE.HalfFloatType);
  opticalDepth.magFilter = opticalDepth.minFilter = THREE.LinearFilter;
  opticalDepth.needsUpdate = true;
  const profile=emissionColumns();
  const glow=new THREE.DataTexture(Uint16Array.from(profile.data,THREE.DataUtils.toHalfFloat),
    profile.width,profile.height,THREE.RGBAFormat,THREE.HalfFloatType);
  glow.magFilter=glow.minFilter=THREE.LinearFilter;
  glow.needsUpdate=true;
  const polarNoise=new THREE.DataTexture(auroraLattice(),auroraSize,auroraSize);
  polarNoise.wrapS=polarNoise.wrapT=THREE.RepeatWrapping;
  polarNoise.magFilter=polarNoise.minFilter=THREE.LinearFilter;
  polarNoise.needsUpdate=true;
  const uniforms = {
    auroraNoise:{value:polarNoise},
    auroraClock:{value:new THREE.Vector4()},auroraActivity:{value:.45},
    glowColumns:{value:glow},glowPhase:{value:new THREE.Vector4()},
    airColumns: { value: opticalDepth }, exposureGain: { value: 1 },
    sunDirection: { value: new THREE.Vector3(1, 0, 0) },
    cloudFlow: { value: stillFlow }, oldFlow: { value: stillFlow },
    cloudClock: { value: new THREE.Vector4(0, 0, 0, 0) }, oldClock: { value: new THREE.Vector4(0, 0, 0, 0) },
    detailHours: { value: new THREE.Vector3() },
    vapor: { value: vaporTexture() },
    terrain: { value: terrain }, cityLights: { value: night },
    referenceClouds: { value: referenceClouds }, ocean: { value: ocean },
    weatherClouds: { value: clouds }, previousWeatherClouds: { value: clouds },
    weatherSun: { value: CLOUD_REGIONS.map(() => new THREE.Vector3()) },
    useWeather: { value: false }, weatherBlend: { value: 1 },
    lowDetail: { value: false }, deckVisibility: { value: 1 }, cloudShadows: { value: true },
    cloudDepth: { value: 0 },
    ...terrainDetail.uniforms,
  };
  const geometry = new THREE.SphereGeometry(1, smallScreen ? 224 : 384, smallScreen ? 144 : 224);
  // Let the solid Earth mask the atmosphere and stars in hardware. Drawing
  // them first shaded the entire sky even when looking straight down.
  const relief = createRelief(scene, uniforms, groundFragment, compact);
  const moon = createMoon(scene, uniforms, skyPath);
  const air = globeLayer(scene, new THREE.SphereGeometry(1, 32, 16), uniforms, atmosphereFragment, 130,
    { side: THREE.BackSide, depthTest: true, depthWrite: false });
  const cloudDeck = globeLayer(scene, geometry, uniforms, cloudFragment, CLOUD_RADIUS, { transparent: true, depthWrite: false });
  air.renderOrder = -2;
  cloudDeck.renderOrder = 2;
  // Reuse the existing ellipsoid, drawing its front faces over the clouds
  // and under the cartography, spacecraft and orbit paths. No extra globe
  // pass when disabled. The 2D renderer shares this small uniform block.
  const signal = footprintUniforms();
  const footprint = globeLayer(scene,geometry,signal.uniforms,/* glsl */ `
    varying vec3 surface;
    ${footprintShader}
    void main() {
      vec3 n = normalize(vec3(surface.x,surface.y/${POLAR_RATIO*POLAR_RATIO},surface.z));
      gl_FragColor = signalOverlay(n);
    }
  `,1,{ transparent:true,depthTest:false,depthWrite:false,toneMapped:false });
  footprint.renderOrder = 2.5;
  footprint.visible = false;
  let outlines;
  let bordersVisible = true;
  const mapAssets = { terrain: terrain.image, southFirst: day.southFirst, cities: night.image, ocean: ocean.image,
    // The full-screen map shares these live GPU textures. Never duplicate
    // the 8K rasters or re-upload pixels when switching projections.
    updateDetail: terrainDetail.updateMap,
    uniforms: { ...signal.uniforms, ...terrainDetail.uniforms, terrain: uniforms.terrain, cityLights: uniforms.cityLights, weatherClouds: uniforms.weatherClouds,
      cloudClock: uniforms.cloudClock, cloudFlow: uniforms.cloudFlow, sunDirection: uniforms.sunDirection,
      oldFlow: uniforms.oldFlow, oldClock: uniforms.oldClock, previousWeatherClouds: uniforms.previousWeatherClouds,
      weatherBlend: uniforms.weatherBlend },
    get clouds() { return uniforms.weatherClouds.value.image; },
    get flow() { return uniforms.cloudClock.value.y > 0 ? uniforms.cloudFlow.value.image.data : null; },
    cloudClock: uniforms.cloudClock.value };
  mapAssets.boundariesReady=loadOutlines(scene, uniforms, mapAssets).then(lines => {
    outlines = lines;
    if (lines) lines.visible = bordersVisible;
  }).catch(error => console.warn('Earth outlines unavailable', error));

  let weather = { status: 'checking' };
  let revision;
  let checking;
  let nextCheck = -Infinity;
  let fadeStart = -Infinity;
  let fadeDuration = 1250;
  let lastDepthTime = -Infinity;
  let cloudMode = 'estimate', replayStart = 0, cloudsVisible = true;
  const detailTimes = [0, 0, 0];

  function trackClouds(tracking, publish) {
    // refreshWeather serializes calls, including transfers. If the worker
    // stalls, discard it and retry on a later poll while the image stays live.
    return new Promise(resolve => {
      const stop = () => {
        clearTimeout(timeout);
        stopTracking = null;
        tracker?.terminate();
        tracker = null;
        resolve(null);
      };
      stopTracking = stop;
      const timeout = setTimeout(stop, tracking.acquire ? 180000 : 90000);
      try {
        tracker ??= new Worker(new URL('./weather-tracker.mjs', import.meta.url), { type: 'module' });
        tracker.onerror = tracker.onmessageerror = stop;
        tracker.onmessage = ({ data }) => {
          if (data.raster) {
            try { publish(data.raster); } catch { stop(); }
            return;
          }
          clearTimeout(timeout);
          stopTracking = null;
          tracker.onmessage = tracker.onerror = tracker.onmessageerror = null;
          resolve(data);
        };
        tracker.postMessage(tracking);
      } catch { stop(); }
    });
  }

  function fadeFlow(flow, firstObservation = false) {
    const previous = uniforms.oldFlow.value;
    if (previous !== stillFlow && previous !== uniforms.cloudFlow.value) previous.dispose();
    uniforms.oldFlow.value = uniforms.cloudFlow.value;
    uniforms.oldClock.value.copy(uniforms.cloudClock.value);
    uniforms.cloudFlow.value = flow;
    uniforms.weatherBlend.value = 0;
    fadeDuration = firstObservation ? 240 : 1250;
    fadeStart = performance.now();
  }

  function advanceWeather(now, cloudLead) {
    const clock = uniforms.cloudClock.value;
    setCloudClock(clock, weather, now, replayStart, cloudLead);
    if (!weather.motion) {
      uniforms.detailHours.value.set(0, 0, 0);
      return;
    }
    const utc = weather.serverTime + Math.max(0, now - weather.receivedAt);
    if (uniforms.weatherBlend.value < 1) {
      uniforms.oldClock.value.z = clock.z;
      uniforms.oldClock.value.w = clock.w;
    }
    for (let i = 0; i < detailTimes.length; i++) {
      const hours = THREE.MathUtils.clamp((utc - detailTimes[i]) / 3600000, 0, 1);
      uniforms.detailHours.value.setComponent(i, hours * clock.y);
    }
  }

  function refreshWeather(now) {
    if (checking || now < nextCheck) return;
    const quality = compact ? 'small' : 'large';
    nextCheck = now + 60000;
    checking = (async () => {
      let latest;
      if (DISCONNECTED) {
        nextCheck=Infinity;
        if (!offlineCloud) { weather={status:'reference'}; return; }
        latest={...offlineCloud,serverTime:Date.now(),offline:true,regions:{},status:'cached'};
      } else if (staticSite) {
        const scan = acquisition ?? trackClouds({acquire:true});
        acquisition = null;
        latest = (await scan)?.weather;
        if (!latest) throw Error('Browser cloud acquisition unavailable');
      } else {
        const response = await fetch(`/api/weather?quality=${quality}`, { signal: AbortSignal.timeout(18000) });
        if (!response.ok) throw Error('Weather feed unavailable');
        latest = await response.json();
        latest.serverTime += (Number(response.headers?.get('age')) || 0)*1000;
      }
      latest.receivedAt = performance.now();
      // A pending browser acquisition shares the current provider requests.
      // Pick up newly complete sectors without waiting a full retry cycle.
      if (staticSite && latest.acquisitionPending) nextCheck = latest.receivedAt + 1250;
      else if (latest.refreshing) nextCheck = now + 8000;
      if (!latest.revision) {
        weather = revision ? { ...weather, status: 'cached' } : latest;
        return;
      }
      if(latest.tracking?.native && !latest.offline){
        const {polar}=(await trackClouds({polar:true}))??{};
        if(polar){
          latest.polar=polar;
          if(polar.refreshing)nextCheck=Math.min(nextCheck,now+8000);
          latest.revision+=':airs:'+polar.serial;
          latest.tracking.revision+=':airs:'+polar.serial;
        }
      }
      const newImage = latest.revision !== revision;
      if(!newImage)latest.footprint=weather.footprint;
      const samePair = latest.tracking && latest.tracking.revision === weather.tracking?.revision;
      latest.motion = samePair ? weather.motion : null;
      const publish = raster => {
        const fromEmpty = !uniforms.useWeather.value && !releaseAssets.referenceClouds;
        if (newImage) {
          latest.footprint=raster.footprint;
          if(renderer.domElement?.dataset){
            const dates=[...(latest.polar?.north??[]),...(latest.polar?.south??[])];
            if(dates.length)renderer.domElement.dataset.airs=[...new Set(dates)].sort().join(', ');
            else delete renderer.domElement.dataset.airs;
          }
          const texture = redChannelTexture(raster);
          earthshine.setClouds(raster.thumbnail);
          texture.wrapS = THREE.RepeatWrapping;
          texture.anisotropy = anisotropy;
          renderer.initTexture(texture);
          // A tab can be hidden mid-fade for an entire weather update cycle.
          const previous = uniforms.previousWeatherClouds.value;
          if (previous !== uniforms.weatherClouds.value) previous.dispose();
          uniforms.previousWeatherClouds.value = uniforms.weatherClouds.value;
          uniforms.weatherClouds.value = texture;
          if (!uniforms.useWeather.value) {
            // Once a live observation is cached the shader never returns to
            // the reference overlay. Keep a valid, already bound sampler.
            uniforms.referenceClouds.value.dispose();
            uniforms.referenceClouds.value = uniforms.terrain.value;
          }
          uniforms.useWeather.value = true;
          const msg=latest.observations?.Meteosat || latest.observations?.['Indian Ocean'];
          if(msg && renderer.domElement?.dataset)
            renderer.domElement.dataset.meteosat=String(new Date(msg).getUTCFullYear());
          revision = latest.revision;
        }
        if (!samePair) trackedRevision = null;
        if (newImage || (!samePair && weather.motion)) fadeFlow(samePair ? uniforms.cloudFlow.value : stillFlow, fromEmpty);
        for (const [index, { product }] of CLOUD_REGIONS.entries()) {
          const date = latest.regions[product];
          detailTimes[index] = date ? Date.parse(date) : 0;
          const vector = uniforms.weatherSun.value[index];
          if (date) vector.copy(sunAt(new Date(date)));
          else vector.set(0, 0, 0);
        }
        terrainDetail.setWeather(latest.regions,
          new Map(CLOUD_REGIONS.map(({product}, index) => [product, uniforms.weatherSun.value[index]])));
        weather = { ...latest, cloudMode };
      };
      const { tracking } = latest;
      if (!newImage) publish(null);
      else if (!latest.native) {
        // Old cached JPEGs are valid observations while the host acquires
        // its first raw infrared imagery. Their motion still runs locally.
        publish(await loadRaster(DISCONNECTED?'/feeds/cloud.jpg':`/orbit-weather/${quality}/${latest.revision}.jpg`, textureLimit,false,DISCONNECTED&&compact?2048:undefined));
      } else if (!tracking?.native) throw Error('Missing cloud observations');
      if (!tracking || (!newImage && tracking.revision === trackedRevision)) return;
      const result = await trackClouds({ ...tracking, compact, textureLimit, requestImage:newImage }, publish);
      if (latest.revision !== revision) throw Error('Could not assemble the new cloud raster');
      if (!result) return;
      if (!result.missing) trackedRevision = tracking.revision;
      if (!result.motion || result.grid?.length !== 360 * 180 * 4) return;
      if (samePair && weather.motion && Object.keys(weather.motion.from).length === Object.keys(result.motion.from).length) return;
      const flow = new THREE.DataTexture(result.grid, 360, 180);
      flow.wrapS = THREE.RepeatWrapping;
      flow.minFilter = flow.magFilter = THREE.LinearFilter;
      flow.needsUpdate = true;
      // If the image is still crossfading, retain its predecessor and the
      // corresponding old flow until both can be released together.
      if (uniforms.weatherBlend.value < 1 && uniforms.cloudFlow.value === stillFlow) uniforms.cloudFlow.value = flow;
      else fadeFlow(flow);
      weather = { ...weather, motion: result.motion };
    })().catch(() => {
      weather = revision ? { ...weather, status: 'cached' } : { status: 'reference' };
    }).finally(() => { checking = null; });
  }

  // Compile a light first pass with real terrain, illumination and advected
  // weather. Keep the expensive programs out of the active scene until BOTH
  // are ready, so cloud tops and their shadows change detail together.
  let readyStages, compileDetail, detailJob, preview = false;
  function startDetail() {
    if (compileDetail && !detailJob) {
      detailJob = compileDetail();
      compileDetail = null;
      // A preview remains usable on a driver failure. Keep the original
      // rejection for callers that explicitly require a full-quality export.
      detailJob.catch(error => console.warn('Keeping the initial Earth shading',error));
    }
    return detailJob;
  }
  async function prepare(camera, progressive = false) {
    refreshWeather(performance.now());
    if (!progressive) {
      await renderer.compileAsync(scene, camera);
      return;
    }
    preview = true;
    const stages = [relief.mesh, cloudDeck].map(mesh => {
      const original = mesh.material;
      mesh.material = new THREE.ShaderMaterial({
        vertexShader: original.vertexShader, fragmentShader: original.fragmentShader,
        transparent: original.transparent, depthWrite: original.depthWrite,
        uniforms, defines: { ORBIT_STARTUP: 1 },
      });
      return { mesh, original };
    });
    await renderer.compileAsync(scene, camera);
    // Wait for the first actual globe frame. A map-only visit doesn't
    // need the detailed 3D programs. No second atlas or framebuffer.
    compileDetail = async () => {
      const compile = ({mesh,original}) => {
        const group = new THREE.Group();
        group.add(new THREE.Mesh(mesh.geometry,original));
        return renderer.compileAsync(group,camera,scene);
      };
      const serial = !renderer.extensions.has('KHR_parallel_shader_compile') ||
        (reduced && ((navigator.deviceMemory??4)<4 || (navigator.hardwareConcurrency??4)<4));
      if (serial) {
        // Bound peak compiler scratch memory, including on software GL.
        for (const stage of stages) {
          await yieldFrame();
          await compile(stage);
        }
      } else await Promise.all(stages.map(compile));
      readyStages = stages;
    };
  }

  return {
    prepare,
    get preview() { return preview; },
    afterDraw() {
      if (compileDetail && !detailJob) setTimeout(startDetail,0);
    },
    async fullQuality() {
      await startDetail();
      this.useFullDetail();
    },
    // Some drivers defer pipeline work to the first draw. Switch between
    // frames once the gesture ends, even if linking finished mid-drag.
    useFullDetail() {
      if (!readyStages) return;
      for (const { mesh, original } of readyStages) {
        mesh.material.dispose();
        mesh.material = original;
      }
      readyStages = null;
      preview = false;
    },
    earthshine,
    moon,
    exposure: uniforms.exposureGain,
    setAtmosphereTime(time){
      airglowPhase(time,uniforms.glowPhase.value);
      auroraPhase(time,uniforms.auroraClock.value);
    },
    setAurora(value){uniforms.auroraActivity.value=THREE.MathUtils.clamp(value,0,1);},
    mapAssets,
    updateFootprint(focus,settings) {
      const frame = signal.update(focus,settings);
      footprint.visible = !!frame;
      return frame;
    },
    siteSunlight: siteSunlight(renderer, uniforms),
    setCloudShadows(value) { uniforms.cloudShadows.value = value; },
    setCloudVisibility(value) { cloudsVisible=value; },
    setMoonVisibility(value) { moon.visible=value; },
    setLowDetail(value) { uniforms.lowDetail.value = value; },
    reflectOn(material, finish) { reflectEarth(material, air.position, uniforms, finish); },
    setBorders(value) {
      bordersVisible = value;
      if (outlines) outlines.visible = value;
    },
    get weather() { return weather; },
    setCloudMode(mode) {
      cloudMode = mode;
      replayStart = performance.now();
      weather = { ...weather, cloudMode };
    },
    updateWeather(direction, now, cloudLead) {
      uniforms.sunDirection.value.copy(direction);
      refreshWeather(now);
      advanceWeather(now, cloudLead);
      if (uniforms.weatherBlend.value < 1) {
        uniforms.weatherBlend.value = Math.min(1, Math.max(0, (now - fadeStart) / fadeDuration));
        if (uniforms.weatherBlend.value === 1) {
          const previous = uniforms.previousWeatherClouds.value;
          if (previous !== uniforms.weatherClouds.value) previous.dispose();
          uniforms.previousWeatherClouds.value = uniforms.weatherClouds.value;
          const old = uniforms.oldFlow.value;
          if (old !== stillFlow && old !== uniforms.cloudFlow.value) old.dispose();
          uniforms.oldFlow.value = uniforms.cloudFlow.value;
        }
      }
    },
    update(direction, camera, height, now, detail, velocity, lead, zoomDistance, cloudLead, siteAltitude, landingCamera, zoomFov) {
      const altitude = siteAltitude ?? Infinity;
      relief.update(camera, now, uniforms.lowDetail.value, altitude);
      const depth = uniforms.lowDetail.value ? 0 : 1;
      const fade = THREE.MathUtils.clamp((now - lastDepthTime) / 350, 0, 1);
      uniforms.cloudDepth.value = THREE.MathUtils.lerp(uniforms.cloudDepth.value, depth, fade);
      if (Math.abs(uniforms.cloudDepth.value - depth) < 0.005) uniforms.cloudDepth.value = depth;
      lastDepthTime = now;
      uniforms.deckVisibility.value = THREE.MathUtils.smoothstep(altitude,7800,17000);
      cloudDeck.visible = cloudsVisible && altitude > 7800;
      if (outlines) outlines.visible = bordersVisible && altitude>25000;
      air.position.copy(camera.position);
      this.updateWeather(direction, now, cloudLead);
      terrainDetail.update(landingCamera ?? camera, height, direction, now, detail, velocity, lead, uniforms.lowDetail.value, zoomDistance, zoomFov);
    },
  };
}

function redChannelTexture({ coverage, width, height }) {
  const texture = new THREE.DataTexture(coverage, width, height, THREE.RedFormat);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function createStars(pixelRatio) {
  const count = 3900;
  const positions = new Float32Array(count * 3);
  const brightness = new Float32Array(count);
  let seed = 19219;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < count; i += 1) {
    const z = random() * 2 - 1;
    const phi = random() * Math.PI * 2;
    // Outside the Moon even at the maximum globe camera distance.
    const r = 220 * Math.sqrt(1 - z * z);
    positions.set([r * Math.cos(phi), 220 * z, r * Math.sin(phi)], i * 3);
    brightness[i] = random() ** 3;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('brightness', new THREE.BufferAttribute(brightness, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { pixelRatio: { value: pixelRatio }, visibility: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float brightness;
      varying float light;
      uniform float pixelRatio;
      uniform float visibility;
      void main() {
        light = brightness * visibility;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = (1.0 + light * 1.65) * pixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float light;
      uniform float visibility;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        float core = 1.0 - smoothstep(0.08, 0.49, r);
        if (core < 0.01) discard;
        vec3 tint = mix(vec3(0.63, 0.74, 0.92), vec3(0.97, 0.94, 0.83), light);
        gl_FragColor = vec4(tint * core * (0.15 * visibility + light * 0.58), 1.0);
      }
    `,
    depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const stars = new THREE.Points(geometry, material);
  stars.renderOrder = -1;
  stars.frustumCulled = false;
  return stars;
}
