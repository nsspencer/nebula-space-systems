import * as THREE from 'three';
import { CAMERA_FOV, EARTH_RADIUS_KM, globeDistance } from './orbit-camera.mjs';

export const MOON_RADIUS = 1737.4 / EARTH_RADIUS_KM;
const rad = Math.PI / 180;

// Rotate the center and both body axes through exactly the same equator of
// date and Earth rotation as the Sun. World coordinates are ECEF (X,Z,-Y).
export function lunarPose(time, satellite, astronomy) {
  const date = new Date(time);
  const rotation = astronomy.Rotation_EQJ_EQD(date);
  const theta = astronomy.SiderealTime(date) * Math.PI / 12;
  function world(v) {
    const eqd = astronomy.RotateVector(rotation, v);
    const {x,y,z} = satellite.eciToEcf(eqd, theta);
    return new THREE.Vector3(x,z,-y);
  }
  const center = world(astronomy.GeoMoon(date)).multiplyScalar(astronomy.KM_PER_AU / EARTH_RADIUS_KM);
  const axis = astronomy.RotationAxis(astronomy.Body.Moon, date);
  const pole = world(axis.north).normalize();
  // The IAU spin angle starts at the ascending node of the lunar equator
  // on the J2000 equator. This preserves libration and the tilt of the poles.
  const node = new astronomy.Vector(-axis.north.y, axis.north.x, 0, axis.north.t);
  const prime = world(node).normalize().applyAxisAngle(pole, (axis.spin % 360) * rad);
  const west = new THREE.Vector3().crossVectors(prime, pole);
  const orientation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(prime, pole, west));
  return {center, orientation};
}

export function lunarTimeline(satellite, astronomy) {
  const step = 30000;
  const pose = {center:new THREE.Vector3(), orientation:new THREE.Quaternion()};
  let start, a, b;
  return time => {
    const key = Math.floor(time / step) * step;
    if (key !== start) {
      a = key === start + step ? b : lunarPose(key, satellite, astronomy);
      b = lunarPose(key + step, satellite, astronomy);
      start = key;
    }
    const t = (time - start) / step;
    pose.center.lerpVectors(a.center,b.center,t);
    pose.orientation.slerpQuaternions(a.orientation,b.orientation,t);
    return pose;
  };
}

// Optional opening shot only. Orbit controls and frame changes remain free.
// Account for camera parallax to keep the Moon clear of the limb on phones.
export function moonOpening(center, sun, aspect, close = false) {
  const axis = center.clone().normalize();
  const side = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0,1,0)).normalize();
  const up = new THREE.Vector3().crossVectors(side,axis);
  if (close) {
    // Put the camera just beyond the Moon, still aimed at Earth's center.
    // The triangle at Earth sets how far off-axis the Moon will appear.
    const wide = aspect >= 1.25;
    const separation = wide ? 0.34 : 0.205;
    const range = MOON_RADIUS / Math.sin(wide ? 0.165 : 0.115 * Math.min(1,aspect));
    const arc = Math.asin(range * Math.sin(separation) / center.length());
    const distance = center.length() * Math.cos(arc) + range * Math.cos(separation);
    const tangent = wide ? side.addScaledVector(up,-0.28).normalize() : up.negate();
    const eye = axis.multiplyScalar(Math.cos(arc)).addScaledVector(tangent,Math.sin(arc));
    const zoom = Math.log((distance-1) / (globeDistance(aspect)-1));
    return {yaw:Math.atan2(-eye.z,eye.x),pitch:Math.asin(eye.y),zoom};
  }
  const offset = Math.atan(0.93 * Math.min(1,aspect) * Math.tan(CAMERA_FOV * rad / 2));
  const turn = offset + Math.asin(globeDistance(aspect) * Math.sin(offset) / center.length());
  const tangent = side.multiplyScalar(side.dot(sun) >= 0 ? 1 : -1).addScaledVector(up,0.45).normalize();
  const eye = axis.multiplyScalar(-Math.cos(turn)).addScaledVector(tangent,Math.sin(turn));
  return {yaw:Math.atan2(-eye.z,eye.x),pitch:Math.asin(eye.y),zoom:0};
}

// LRO color and laser altimetry from NASA's CGI Moon Kit, centered at 0°.
// Keep the ordinary few-pixel disk cheap. Only a camera close enough to
// resolve surface relief needs the original map and elevation texture.
export function createMoon(scene, air, skyShader) {
  const uniforms = {
    sunDirection: air.sunDirection, exposureGain: air.exposureGain, airColumns: air.airColumns,
    lowDetail:air.lowDetail,auroraNoise:air.auroraNoise,auroraClock:air.auroraClock, auroraActivity:air.auroraActivity,
    glowColumns:air.glowColumns, glowPhase:air.glowPhase,
    lunarColor:{value:null}, lunarHeight:{value:null}, hasColor:{value:false}, hasHeight:{value:false},
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 surface;
      varying vec3 face;
      varying vec3 pole;
      varying vec2 lunarUV;
      void main() {
        surface = (modelMatrix * vec4(position,1.)).xyz;
        face = mat3(modelMatrix) * normal;
        pole = modelMatrix[1].xyz;
        lunarUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${skyShader}
      uniform sampler2D lunarColor;
      uniform sampler2D lunarHeight;
      uniform bool hasColor, hasHeight;
      varying vec3 face;
      varying vec3 pole;
      varying vec2 lunarUV;

      vec3 lunarNormal(vec3 n) {
        if (!hasHeight) return n;
        vec2 pixel = 1.0 / vec2(textureSize(lunarHeight,0));
        float x = texture2D(lunarHeight,lunarUV + vec2(pixel.x,0.)).r
                - texture2D(lunarHeight,lunarUV - vec2(pixel.x,0.)).r;
        float y = texture2D(lunarHeight,lunarUV + vec2(0.,pixel.y)).r
                - texture2D(lunarHeight,lunarUV - vec2(0.,pixel.y)).r;
        vec3 east = cross(normalize(pole),n);
        float ring = max(0.1,length(east));
        east /= ring;
        // The JPEG is a relief proxy. Taper the east gradient near the poles.
        return normalize(n - 0.93*(east*x/ring + cross(n,east)*y));
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 line = surface - cameraPosition;
        vec3 ray = normalize(line);
        vec3 normal = normalize(face);
        vec3 n = lunarNormal(normal);
        vec3 light = normalize(sunDirection - surface / 23455.);
        float incidence = max(0.,dot(n,light)) * smoothstep(-0.08,0.0,dot(normal,light));
        float view = max(0.,dot(normal,-ray));
        // Lunar dust has a broad, shallow brightness falloff at the limb.
        float reflectance = mix(2.*incidence / max(0.04,incidence+view),incidence,0.22);
        vec3 albedo = hasColor ? texture2D(lunarColor,lunarUV,-0.45).rgb : vec3(0.51,0.49,0.47);
        // Angular extent of Earth as seen from each point on the Moon.
        vec3 toEarth = normalize(-surface);
        float earthRadius = 1./length(surface);
        float separation = length(cross(toEarth,light));
        float sunlight = dot(toEarth,light) > 0. ?
          smoothstep(earthRadius-0.00465,earthRadius+0.00465,separation) : 1.;
        float earthPhase = max(0.,0.5 - 0.5*dot(toEarth,light));
        vec3 bounce = vec3(0.006,0.010,0.017) * square(earthPhase) * max(0.,dot(n,toEarth));
        vec3 color = albedo * (sunlight * reflectance * vec3(1.78,1.75,1.72) + bounce);
        gl_FragColor = vec4(spaceColor(ray,color,length(line)),1.);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(MOON_RADIUS,96,48),material);
  mesh.renderOrder = -1.5; // after the atmospheric background, before stars
  mesh.position.set(60,0,0);
  scene.add(mesh);
  const loader = new THREE.TextureLoader();
  let loading = false, detailed = false;
  function loadMap(name, color, full) {
    loader.load('/orbit-assets/moon-'+name+'.jpg', texture=>{
      if (color && !full) {
        if (detailed && uniforms.hasColor.value) return;
        const preview = document.createElement('canvas');
        preview.width=512;
        preview.height=256;
        const ctx=preview.getContext('2d');
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(texture.image,0,0,512,256);
        texture.image=preview;
      }
      texture.wrapS=THREE.RepeatWrapping;
      if(color) {
        texture.colorSpace=THREE.SRGBColorSpace;
        uniforms.lunarColor.value?.dispose();
        uniforms.lunarColor.value=texture;
        uniforms.hasColor.value=true;
      } else {
        uniforms.lunarHeight.value=texture;
        uniforms.hasHeight.value=true;
      }
    },undefined,()=>console.warn('Lunar texture unavailable:',name));
  }
  mesh.onBeforeRender = (renderer, scene, camera)=>{
    if (detailed) return;
    const diameter = MOON_RADIUS * renderer.domElement.height * camera.projectionMatrix.elements[5]
      / camera.position.distanceTo(mesh.position);
    if (diameter > 120) {
      detailed=true;
      loadMap('lroc',true,true);
      loadMap('lola',false,true);
    } else if (!loading) {
      loading=true;
      loadMap('lroc',true,false);
    }
  };
  return mesh;
}
