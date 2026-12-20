import * as THREE from 'three';

// NOAA ETOPO 2022, one arc minute. Each 10° cell carries a 12-texel
// apron on every side for interpolation and low-Sun shadow lookups.
const COLS = 36, ROWS = 18, COUNT = COLS * ROWS;
const MAX_INSTANCES = 2048;
const SIDE = 624, BYTES = SIDE * SIDE * 4;
const angle = Math.PI / ROWS;
const polar = 6356.752 / 6378.137;
const smooth = THREE.MathUtils.smoothstep;
const shared = /* glsl */ `
  uniform sampler2D reliefWorld;
  uniform highp sampler2DArray reliefTiles;
  uniform float reliefGain;
  varying vec2 reliefUV;
  flat varying vec4 reliefCell;
  flat varying vec4 adjacent;
  flat varying vec4 junctions;
  varying float landHeight;

  float tileWeight(vec2 p, float opacity, vec4 neighbors) {
    // Both sides of a join use the lesser resident opacity. Four-way
    // corners converge to the common overview while a cell is missing.
    vec4 edge = smoothstep(vec4(0.), vec4(0.018), vec4(p, 1.0 - p));
    vec2 tx = vec2(1. - edge.x, 1. - edge.z);
    float mid = opacity + dot(tx, neighbors.xz - opacity);
    float top = neighbors.y + dot(tx, junctions.xy - neighbors.y);
    float bottom = neighbors.w + dot(tx, junctions.zw - neighbors.w);
    return max(0., mid + (1. - edge.y)*(top - mid) + (1. - edge.w)*(bottom - mid));
  }

  vec3 localAddress(vec2 p, float layer) {
    return vec3((12.0 + p * 600.0) / 624.0, layer);
  }
`;

export const reliefVertex = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${shared}
  attribute vec4 cell;
  attribute vec4 edges;
  attribute vec4 corners;
  attribute vec3 patchArea;
  varying vec3 surface;
  void main() {
    // Build a geodetic grid on the oblate ellipsoid. Integer cell boundaries
    // match exactly, including at the date line and the two poles.
    vec2 p = patchArea.xy + vec2(position.x + 0.5, 0.5 - position.y) * patchArea.z;
    junctions = corners;
    vec2 uv = (cell.xy + p) / vec2(36.,18.);
    float lon = (fract(uv.x) - 0.5) * 6.28318530718;
    float lat = (0.5 - uv.y) * 3.14159265359;
    float ring = max(0.0, cos(lat));
    vec3 n = vec3(ring * cos(lon), sin(lat), -ring * sin(lon));
    const float polar2 = ${polar*polar};
    vec3 base = vec3(n.x, n.y * polar2, n.z) * inversesqrt(1.0 - (1.0 - polar2) * n.y*n.y);
    float elevation = textureLod(reliefWorld, uv, 0.).b;
    if (cell.w > 0.) {
      float local = textureLod(reliefTiles, localAddress(p, cell.z), 0.).b;
      elevation = mix(elevation, local, tileWeight(p, cell.w, edges));
    }
    landHeight = elevation * 8.16 * reliefGain * smoothstep(0.,0.02,ring);
    surface = base + n * (landHeight / 6378.137);
    reliefCell = cell;
    adjacent = edges;
    reliefUV = p;
    gl_Position = projectionMatrix * viewMatrix * vec4(surface,1.);
    #include <logdepthbuf_vertex>
  }
`;

export const reliefLighting = /* glsl */ `
  ${shared}
  // Precomputed gradients give the local normal with one texture lookup.
  // Preserve independent geometric normals for weather, sea and atmosphere.
  vec2 terrainLight(vec3 n, float sun, float water, float footprint) {
    if (reliefGain <= 0. || water >= 0.998 || sun < -0.055) return vec2(sun, 1.);
    vec2 uv = (reliefCell.xy + reliefUV) / vec2(36.,18.);
    float lod = log2(max(1., footprint * (2160. / 6.28318530718)));
    vec4 field = textureLod(reliefWorld, uv, lod);
    float amount = tileWeight(reliefUV, reliefCell.w, adjacent) * (1. - smoothstep(0.00042,0.00165,footprint));
    vec3 address = localAddress(reliefUV, reliefCell.z);
    if (amount > 0.) field = mix(field, textureLod(reliefTiles, address, 0.), amount);
    float strength = reliefGain * (1. - water) * smoothstep(0.,0.03,length(n.xz));
    vec2 slope = (field.rg * 255. - 128.) * (strength / 256.);
    vec3 east = vec3(n.z,0.,-n.x) / max(0.0001, length(n.xz));
    vec3 north = cross(n, east);
    float incidence = dot(sunDirection, normalize(n - slope.x*east - slope.y*north));
    // At grazing light, test the ridges up-sun at four increasing ranges.
    // Shorter steps at high latitudes keep all reads in the padded tile.
    if (!lowDetail && amount > 0.01 && sun > -0.035 && sun < 0.52 && incidence > 0. && field.b > 0.001) {
      vec2 bearing = vec2(dot(sunDirection, east), -dot(sunDirection, north));
      vec2 along = normalize(bearing) / vec2(max(0.05,length(n.xz)), 1.);
      float spacing = 1.85 / max(1.,abs(along.x));
      vec2 stepUV = along * (spacing / (1.85 * 624.));
      float ridge = -1.;
      float level = textureLod(reliefTiles, address, 0.).b;
      for(int i=0; i<4; i++){
        float stride = float(1 << i);
        float km = spacing * stride;
        float sampleH = textureLod(reliefTiles, address + vec3(stepUV * stride,0.),0.).b;
        ridge = max(ridge, (sampleH - level) * 8.16 / km - km / 12756.274);
      }
      float grade = sun / length(bearing);
      float shadow = smoothstep(grade - 0.018, grade + 0.028, ridge);
      incidence *= 1. - 0.92 * amount * strength * shadow * (1. - smoothstep(0.38,0.52,sun));
    }
    return vec2(incidence, 1. - 0.38 * field.a * strength);
  }
`;

function bounds(x, y, span) {
  const lon = (x + span/2)*angle - Math.PI, lat = Math.PI / 2 - (y + span/2)*angle;
  const c = Math.cos(lat);
  const center = new THREE.Vector3(c*Math.cos(lon), Math.sin(lat)*polar*polar, -c*Math.sin(lon));
  center.multiplyScalar(1 / Math.hypot(center.x,center.y/polar,center.z));
  const radius = 0.5 * angle * span * Math.hypot(1, c + 0.09*span) + 0.002;
  return new THREE.Sphere(center,radius);
}

function patch(id) {
  const x = id % COLS, y = Math.floor(id / COLS);
  return {id, x, y, bounds:bounds(x,y,1), priority:0, slot:-1, fade:0, retry:0, parts:null};
}

function subdivide(p) {
  return Array.from({length:16},(_,i)=>{
    const u = (i%4)/4, v = Math.floor(i/4)/4;
    return {p, u, v, bounds:bounds(p.x+u,p.y+v,0.25)};
  });
}

export function reliefResolution(altitude, count, compact) {
  // Nearby cells have 4x4 subpatches. Bound vertex work even near the poles.
  let steps = altitude < 310 ? 128 : altitude < 940 ? 32 : altitude < 2700 ? 16 : altitude < 7000 ? 32 : 16;
  while (steps > 8 && count * (steps+1)**2 > 320000) steps /= 2;
  return compact ? Math.max(8,steps / 2) : steps;
}

function makeGrid(steps) {
  const grid = new THREE.PlaneGeometry(1,1,steps,steps);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(grid.index);
  g.setAttribute('position',grid.attributes.position);
  for (const name of ['cell','edges','corners','patchArea']) {
    const size = name==='patchArea' ? 3 : 4;
    g.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES*size),size).setUsage(THREE.DynamicDrawUsage));
  }
  g.instanceCount=0;
  return g;
}

async function readGrid(name,size) {
  const response = await fetch('/orbit-relief/'+name, {priority:'high',signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error('Missing elevation grid '+name);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== size) throw Error('Incorrect elevation grid size');
  return bytes;
}

export function createRelief(scene, uniforms, fragmentShader, compact) {
  const capacity = compact ? 6 : 12;
  const tiles = new THREE.DataArrayTexture(new Uint8Array(capacity * BYTES), SIDE, SIDE, capacity);
  tiles.minFilter = tiles.magFilter = THREE.LinearFilter;
  tiles.needsUpdate = true;
  const world = new THREE.DataTexture(new Uint8Array([128,128,0,0]),1,1);
  world.wrapS = THREE.RepeatWrapping;
  world.minFilter = world.magFilter = THREE.LinearFilter;
  world.needsUpdate = true;
  const gain = {value:0};
  Object.assign(uniforms,{reliefWorld:{value:world}, reliefTiles:{value:tiles}, reliefGain:gain});
  const grids = new Map();
  function grid(steps) {
    if (!grids.has(steps)) grids.set(steps, makeGrid(steps));
    return grids.get(steps);
  }
  const mesh = new THREE.Mesh(grid(16),new THREE.ShaderMaterial({uniforms,vertexShader:reliefVertex,fragmentShader}));
  mesh.renderOrder = -3;
  mesh.frustumCulled = false;
  scene.add(mesh);
  const patches = Array.from({length:COUNT},(_,i)=>patch(i));
  const matrix = new THREE.Matrix4(), frustum = new THREE.Frustum();
  const eye = new THREE.Vector3(), forward = new THREE.Vector3(), delta = new THREE.Vector3();
  const visible = [], parts = [], requests = new Set(), ready = [], slots = new Array(capacity);
  let peaks, overviewTime, reload = 0, loading = false, wanted = new Set();
  let lastPlan = -Infinity;
  const plannedWorld = new THREE.Matrix4(), plannedProjection = new THREE.Matrix4();
  let plannedLow, refreshPlan = true;
  function overview() {
    loading = true;
    readGrid('overview',COUNT + 2160*1080*4).then(bytes=>{
      peaks = bytes.subarray(0,COUNT);
      refreshPlan = true;
      const texture = new THREE.DataTexture(bytes.subarray(COUNT),2160,1080);
      texture.wrapS = THREE.RepeatWrapping;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = texture.needsUpdate = true;
      uniforms.reliefWorld.value = texture;
      world.dispose();
    }).catch(error=>{
      console.warn('Using smooth Earth while elevation is unavailable',error);
      reload = performance.now()+60000;
    }).finally(()=>{loading=false;});
  }
  function inView(b,horizon) {
    const facing = b.center.x*eye.x + b.center.y*eye.y/polar + b.center.z*eye.z;
    return facing >= Math.cos(horizon + b.radius + 0.056) && frustum.intersectsSphere(b);
  }
  function plan(camera,now,altitude,low) {
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix);
    camera.getWorldDirection(forward);
    eye.copy(camera.position);
    eye.y /= polar;
    const horizon = Math.acos(Math.min(1,1/eye.length()));
    eye.normalize();
    visible.length = 0;
    parts.length = 0;
    for (const p of patches) {
      if (!inView(p.bounds,horizon)) continue;
      if (altitude < 2700) {
        p.parts ??= subdivide(p);
        const prior = parts.length;
        for (const part of p.parts) if (inView(part.bounds,horizon)) parts.push(part);
        if (prior===parts.length) continue;
      }
      visible.push(p);
    }
    // If a very wide lens sees too many patches, draw the complete cells.
    if (parts.length>MAX_INSTANCES) parts.length=0;
    const steps = reliefResolution(altitude,parts.length || visible.length,compact || low);
    mesh.geometry = grid(steps);
    if (!peaks || altitude>2700 || now-lastPlan < 110 && now>=lastPlan) {
      if(altitude>2700) wanted.clear();
      return;
    }
    lastPlan=now;
    const choices = [];
    for(const p of visible) {
      if (!peaks[p.id]) continue;
      delta.subVectors(p.bounds.center,camera.position);
      const dist = delta.length();
      const offAxis = 1 - delta.dot(forward) / Math.max(1e-6, dist);
      p.priority = (dist + 0.1*offAxis) * (p.slot>=0 ? 0.82 : 1);
      choices.push(p);
    }
    choices.sort((a,b)=>a.priority-b.priority);
    wanted = new Set(choices.slice(0,capacity));
  }

  function stream(now,low) {
    let installed = false;
    if (!peaks && !loading && now>=reload) overview();
    // Bound the queue and replace only an unneeded layer. A late response
    // after a fast camera turn should never evict the new center of view.
    while(ready.length){
      const {p,data} = ready.shift();
      requests.delete(p);
      if(!wanted.has(p)) continue;
      let index = slots.findIndex(other=>!other);
      if(index<0) index = slots.findIndex(other=>!wanted.has(other));
      if(index<0) break;
      if(slots[index]) {
        slots[index].slot = -1;
        slots[index].fade = 0;
      }
      slots[index]=p;
      p.slot=index;
      p.start=now;
      tiles.image.data.set(data,index*BYTES);
      tiles.addLayerUpdate(index);
      tiles.needsUpdate=true;
      installed = true;
      break;
    }
    for(const p of wanted){
      if(requests.size >= (low||compact ? 1:2)) break;
      if(p.slot>=0 || requests.has(p) || p.retry>now) continue;
      requests.add(p);
      readGrid(p.y+'-'+p.x,BYTES).then(data=>ready.push({p,data})).catch(()=>{
        p.retry=performance.now()+30000;
        requests.delete(p);
      });
    }
    return installed;
  }

  const neighbor = (x,y) => patches[y*COLS+(x+COLS)%COLS]?.fade ?? 0;
  function update(camera,now,low,siteAltitude) {
    const altitude = Math.max(0,(Math.hypot(camera.position.x,camera.position.y/polar,camera.position.z)-1)*6378.137);
    // Keep the frustum result and instance buffers while the camera rests.
    // A newly available overview or a deferred tile selection still needs
    // a pass even if the camera stopped immediately after a drag.
    const changed = refreshPlan || low !== plannedLow ||
      !plannedWorld.equals(camera.matrixWorld) || !plannedProjection.equals(camera.projectionMatrix);
    if (changed) {
      plan(camera,now,altitude,low);
      plannedWorld.copy(camera.matrixWorld);
      plannedProjection.copy(camera.projectionMatrix);
      plannedLow = low;
      refreshPlan = !!peaks && altitude <= 2700 && lastPlan !== now;
    }
    let dirty = stream(now,low) || changed;
    if (peaks) overviewTime ??= now;
    // The launch-site closeups use local ground coordinates at sea level.
    gain.value = peaks ? smooth(now-overviewTime,0,650) * smooth(siteAltitude,12000,85000) : 0;
    const refinement = 1-smooth(altitude,1250,2700);
    for(const p of slots) if(p) {
      const fade = refinement * smooth(now-p.start,0,460);
      if (p.fade !== fade) dirty = true;
      p.fade = fade;
    }
    if (!dirty) return;
    const {cell,edges,corners,patchArea} = mesh.geometry.attributes;
    let count=0;
    for(const part of parts.length ? parts : visible) {
      const p = part.p ?? part;
      const {x,y,fade}=p;
      cell.setXYZW(count,x,y,Math.max(0,p.slot),fade);
      patchArea.setXYZ(count,part.u ?? 0,part.v ?? 0,parts.length ? 0.25 : 1);
      if(fade){
        const left=Math.min(fade,neighbor(x-1,y)), right=Math.min(fade,neighbor(x+1,y));
        const up=Math.min(fade,neighbor(x,y-1)), down=Math.min(fade,neighbor(x,y+1));
        edges.setXYZW(count,left,up,right,down);
        corners.setXYZW(count, Math.min(left,up,neighbor(x-1,y-1)),Math.min(right,up,neighbor(x+1,y-1)),
          Math.min(left,down,neighbor(x-1,y+1)),Math.min(right,down,neighbor(x+1,y+1)));
      } else {
        edges.setXYZW(count,0,0,0,0);
        corners.setXYZW(count,0,0,0,0);
      }
      count++;
    }
    mesh.geometry.instanceCount = count;
    if (count) for (const attr of [cell,edges,corners,patchArea]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0,count*attr.itemSize);
      attr.needsUpdate=true;
    }
  }
  return {mesh,update};
}

