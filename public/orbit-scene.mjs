import * as THREE from 'three';
import { GLTFLoader } from '/vendor/three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from '/vendor/three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from '/vendor/three/addons/libs/meshopt_decoder.module.js';
import * as satellite from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import { rideState, satelliteRecord, solarDirection, solarTimeline } from './astro.mjs';
import { createStars, loadEarth } from './orbit-earth.mjs';
import { sunlightFraction } from './forces.mjs';
import {earthMemoryPreference} from './workspace-view.mjs';
import { lunarTimeline, moonOpening } from './orbit-moon.mjs';
import { auroraPole, cloudShadowView, movingCloudView } from './orbit-imagery.mjs';
import { createOrbitObjects, createGlobeObjects, createOrbitTrace, earthBlocks, globeSpeed, rideDepthLayer } from './orbit-objects.mjs';
import { createLightningLayer } from './orbit-lightning.mjs';
import { attitudeController, attitudeNote, batchRigidParts, localFrame, mountFor, solarArrays } from './orbit-attitude.mjs';
import { CAMERA_FOV, EARTH_RADIUS_KM, MODEL_RADIUS, RADIUS_METERS, chaseCamera, descentPose, exposureMeter, flightPose, globeDistance, globeFov, globePose, transferPose, glide } from './orbit-camera.mjs';
import { modelTransfer, spacecraftFor } from './spacecraft.mjs';
import {createRideMotion} from './ride-motion.mjs';
import { pickEarth, projectEarth } from './earth-picking.mjs';

const DEGREES = Math.PI / 180;
const worldVector = ({ x, y, z }, scale = 1) => new THREE.Vector3(x * scale, z * scale, -y * scale);
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const ease = n => n * n * (3 - 2 * n);
const segment = (amount, from, to) => ease(clamp((amount - from) / (to - from), 0, 1));

function finishSurface(object, key, earth) {
  const material = object.material;
  const { name, userData } = material;
  const foil = userData.foil || object.name.startsWith('foil') || name.startsWith('foil');
  const cells = key==='debris-solar-shard' || userData.panel || object.name.startsWith('solar-panel') ||
    /^(shiny_panel|ArrayCells|solar-cell|cell\d+)$/.test(name);
  const flat = material.roughness === 1 && material.metalness === 0;
  if (material.map) material.map.anisotropy = 4;
  if (cells) {
    const starlink = key.startsWith('starlink-');
    if (flat || name === 'ArrayCells' || key==='debris-solar-shard') {
      material.metalness = 0.32;
      material.roughness = 0.255;
    }
    if (starlink) material.color.lerp(new THREE.Color(0x152749), 0.36);
    earth.reflectOn(material, starlink ? 'starlink' : 'cells');
  } else if (key === 'grab-1' && name === 'chrome') {
    earth.reflectOn(material, 'chrome');
  } else {
    if (flat) {
      // Separate dark equipment, white insulating covers and exposed metal.
      const { r, g, b } = material.color;
      const painted = Math.min(r, g, b) > 0.65 || Math.max(r, g, b) < 0.065;
      material.metalness = foil ? 0.82 : painted ? 0.14 : 0.52;
      material.roughness = foil ? 0.31 : painted ? 0.56 : 0.39;
    }
    if (material.metalness >= 0.5 && material.roughness <= 0.45) earth.reflectOn(material, 'metal');
  }
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
// The station uses 19 square maps, all >=512 px. Resize in the decoder
// instead of first materializing all the originals plus a second bitmap set.
const stationLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(parser=>{
  if(parser.textureLoader?.isImageBitmapLoader)parser.textureLoader.setOptions({
    premultiplyAlpha:'none',resizeWidth:512,resizeHeight:512,resizeQuality:'high',
  });
  return {name:'NebulaStationMaps'};
});

// The common depth shader must not retain a color map from a prior flight.
// Only cutout geometry needs to sample a texture to cast its shadow.
function prepareShadow(renderer, object, camera, shadowCamera, geometry, depthMaterial) {
  if (!depthMaterial.alphaTest) depthMaterial.map = null;
}

// GLTFLoader can reuse a bitmap for several material slots. Resize once
// before the first GPU upload and release the original only after all
// references have been replaced. Automatic quality keeps native detail.
async function compactMaps(materials) {
  if (typeof createImageBitmap !== 'function') return;
  const sources = new Map();
  for (const material of materials) for (const texture of Object.values(material)) {
    if (!texture?.isTexture) continue;
    const image = texture.image;
    if (!image?.close || Math.max(image.width, image.height) <= 512) continue;
    if (!sources.has(image)) sources.set(image, new Set());
    sources.get(image).add(texture.source);
  }
  for (const [image, refs] of sources) {
    const ratio = 512 / Math.max(image.width, image.height);
    let smaller;
    try {
      smaller = await createImageBitmap(image, {
        resizeWidth: Math.max(1, Math.round(image.width * ratio)),
        resizeHeight: Math.max(1, Math.round(image.height * ratio)),
        resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
      });
    } catch { continue; }
    for (const ref of refs) ref.data = smaller;
    image.close();
  }
}

async function loadSpacecraft(key, earth, reduced, bytes) {
  const decoder = reduced && key==='iss' ? stationLoader : loader;
  const { scene: model } = await decoder.parseAsync(bytes, '/orbit-assets/');
  const bounds = new THREE.Box3().setFromObject(model, true);
  const center = bounds.getCenter(new THREE.Vector3());
  // The docking modules extend asymmetrically. Pivot through the central
  // truss over Destiny instead of the midpoint between docking ports.
  if (key === 'iss') center.set(0, 4.3, 5.6);
  if (key === 'tiangong' || key === 'grab-1') center.set(0, 0, 0);
  const size = bounds.getSize(new THREE.Vector3());
  const mount = mountFor(key);
  const arrays = solarArrays(model, key, center);
  const finished = new Set();
  const vertex = new THREE.Vector3();
  let radiusSq = 0;
  // Compute the actual radius once. A box diagonal overestimates sparse trusses
  // and antennas, leaving some spacecraft tiny in the frame.
  model.traverse(object => {
    if (!object.isMesh) return;
    const points = object.geometry.attributes.position;
    for (let i = 0; i < points.count; i++) {
      vertex.fromBufferAttribute(points, i).applyMatrix4(object.matrixWorld);
      radiusSq = Math.max(radiusSq, vertex.distanceToSquared(center));
    }
    object.castShadow = object.receiveShadow = true;
    object.onBeforeShadow = prepareShadow;
    if (!finished.has(object.material)) {
      finishSurface(object, key, earth);
      finished.add(object.material);
    }
  });
  if (!Number.isFinite(radiusSq) || radiusSq <= 0) throw new Error('Invalid spacecraft dimensions.');
  if (reduced) await compactMaps(finished);
  // GOES-R has many separate hardware meshes on the same rigid supports.
  // The stations' repeated wings have independent bearings.
  if (key === 'satellite') batchRigidParts(model, mergeGeometries);
  const craft = new THREE.Group();
  model.position.sub(center);
  craft.add(model);
  craft.scale.setScalar(MODEL_RADIUS / Math.sqrt(radiusSq));
  const longest = Math.max(size.x, size.y, size.z);
  const elongated = segment(longest / size.length(), 0.63, 0.96);
  const fill = { iss: 0.90, tiangong: 0.87, hubble: 0.74, 'grab-1': 0.96 }[key] ?? THREE.MathUtils.lerp(0.58, 0.78, elongated);
  const span = new THREE.Vector3();
  if (mount === 'spin' || longest === size.y) span.y = 1;
  else if (longest === size.x) span.x = 1;
  else span.z = 1;
  craft.userData = { mount, fill, arrays, span, size:size.toArray() };
  return craft;
}

function releaseSpacecraft(craft) {
  const textures = new Set();
  craft.traverse(object => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    for (const value of Object.values(object.material)) if (value?.isTexture) textures.add(value);
    object.material.dispose();
  });
  for (const texture of textures) {
    texture.dispose();
    texture.image?.close?.();
  }
}

// Reuse the multisampled display buffer. After clearDepth + the vehicle pass,
// a far-plane triangle with GreaterDepth touches only the spacecraft. This
// keeps cloud motion, other satellites and lightning out of the temporal blend.
function vehicleAntialias(renderer) {
  const size = new THREE.Vector2(), origin = new THREE.Vector2();
  const previous = new THREE.Quaternion(), relative = new THREE.Quaternion();
  const face = new THREE.Vector3(), previousFace = new THREE.Vector3();
  const screen = new THREE.Scene(), camera = new THREE.Camera();
  const uniforms = {
    history: { value: null }, crop: { value: new THREE.Vector4() }, weight: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, toneMapped: false, depthWrite: false, depthFunc: THREE.GreaterDepth,
    vertexShader: /* glsl */ `
      varying vec2 sampleUV;
      uniform vec4 crop;
      void main() {
        sampleUV = uv;
        gl_Position = vec4((position.xy + 1.0) * crop.zw + crop.xy - 1.0, 1.0, 1.0);
      }
    `,
    // The history already contains display-encoded color.
    fragmentShader: /* glsl */ `
      varying vec2 sampleUV;
      uniform sampler2D history;
      uniform float weight;
      void main() { gl_FragColor = vec4(texture2D(history, sampleUV).rgb, weight); }
    `,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  screen.add(quad);
  let history, last = -Infinity, distance = 0, phase = 0, previousLight = 0;
  function reset() {
    last = -Infinity;
    phase = 0;
  }
  function release() {
    reset();
    history?.dispose();
    history = uniforms.history.value = null;
  }
  function draw(scene, view, body, panel, now, light, enabled) {
    if (!enabled) {
      reset();
      renderer.render(scene, view);
      return;
    }
    renderer.getDrawingBufferSize(size);
    const side = Math.min(size.x, size.y);
    if (history?.image.width !== side) {
      release();
      history = new THREE.FramebufferTexture(side, side);
      uniforms.history.value = history;
    }
    origin.set(Math.floor((size.x - side) / 2), Math.floor((size.y - side) / 2));
    uniforms.crop.value.set(2 * origin.x / size.x, 2 * origin.y / size.y, side / size.x, side / size.y);
    relative.copy(view.quaternion).invert();
    if (panel) face.copy(panel).applyQuaternion(relative);
    relative.multiply(body);
    const range = view.position.length();
    const motion = side * 0.5 * Math.max(relative.angleTo(previous),
      face.distanceTo(previousFace), Math.abs(distance - range) / range);
    // Do not carry a specular glint across an eclipse boundary or a time jump.
    const stable = now - last < 100 && (light > 0) === (previousLight > 0) && Math.abs(light - previousLight) < 0.05;
    const weight = stable ? 0.43 * (1 - THREE.MathUtils.smoothstep(motion, 0.24, 1.25)) : 0;
    previousLight = light;
    uniforms.weight.value = weight;
    const projection = view.projectionMatrix.elements;
    const dx = projection[8], dy = projection[9];
    // Subpixel offsets supplement hardware MSAA only while the model moves.
    const jitter = Math.min(1, motion * 6) * weight * 0.64;
    projection[8] += (phase & 1 ? 1 : -1) * jitter / size.x;
    projection[9] += (phase & 2 ? 1 : -1) * jitter / size.y;
    renderer.render(scene, view);
    projection[8] = dx;
    projection[9] = dy;
    if (weight > 0) renderer.render(screen, camera);
    // A fast turn cannot use temporal history. Seed it again only once
    // subpixel motion resumes, avoiding a full crop copy during every drag.
    if (motion < 1.25) renderer.copyFramebufferToTexture(history, origin);
    previous.copy(relative);
    previousFace.copy(face);
    distance = range;
    phase = (phase + 1) % 4;
    last = motion < 1.25 ? now : -Infinity;
  }
  return { draw, release };
}

export async function createOrbitScene(canvas,{defer=false}={}) {
  const smallScreen = matchMedia('(max-width: 760px)').matches;
  const reduced = earthMemoryPreference().mode==='compact';
  const compactEarth = smallScreen || reduced;
  canvas.dataset.earthMemory=reduced?'compact':'auto';
  const maxRatio = Math.min(window.devicePixelRatio || 1, smallScreen ? 1.7 : 2);
  let pixelRatio = maxRatio;
  // Prefer the faster GPU for the larger desktop atlas and oblique filtering.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !reduced, alpha: false, logarithmicDepthBuffer: true,
    powerPreference: smallScreen ? 'default' : 'high-performance' });
  const sunAt = solarTimeline(satellite, astronomy);
  const moonAt = lunarTimeline(satellite, astronomy);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.16;
  renderer.shadowMap.enabled = !smallScreen;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const temporal = vehicleAntialias(renderer);
  let smoothing = true, lowDetail = false;

  const scene = new THREE.Scene();
  let analysisLayer;
  scene.background = new THREE.Color('#01030a');
  // Render the nearby craft in meters with its own depth range. The globe uses Earth radii.
  const vehicleScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.00000028, 360);
  const landingCamera = new THREE.PerspectiveCamera();
  const vehicleCamera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.45, 2600);
  let guides,vehicleDepth=false;
  const stars = createStars(pixelRatio);
  scene.add(stars);
  const objects = createOrbitObjects(scene, pixelRatio);
  let pendingRideFrame;
  const globeLayer=new THREE.Group();scene.add(globeLayer);
  // Hiding the catalog leaves the selected orbit and its reticle available.
  const catalogLayer = new THREE.Group();
  globeLayer.add(catalogLayer);
  const globeObjects = createGlobeObjects(catalogLayer, satellite);
  const orbitTrace = createOrbitTrace(globeLayer, satellite);
  let globe = false;
  const lightning = createLightningLayer(scene);
  const attitude = attitudeController();
  let motion,automatic=true,passive=false;
  const temeToWorld=new THREE.Quaternion(),modelPose=new THREE.Quaternion();
  const equator=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),-Math.PI/2);
  const spinPole=new THREE.Vector3(0,1,0);
  let profileOverride;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const chase = chaseCamera();
  const worldSpan = new THREE.Vector3();
  const modelOffset=new THREE.Quaternion(),modelEuler=new THREE.Euler();
  let movingCamera = true;
  const key = new THREE.DirectionalLight(0xfff2dd, 3.9);
  key.castShadow = !smallScreen;
  key.shadow.autoUpdate = false;
  const shadowDirection = new THREE.Vector3();
  const shadowPose = new THREE.Quaternion();
  key.shadow.mapSize.setScalar(reduced ? 512 : 1024);
  Object.assign(key.shadow.camera, { near: 5, far: 52, left: -16, right: 16, top: 16, bottom: -16 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.012;
  key.shadow.bias = -0.00016;
  const bounce = new THREE.HemisphereLight(0x000000, 0x000000, 1);
  // Only the Sun casts a sharp highlight. Earthshine and the low display
  // fill are diffuse. Polished surfaces sample the actual globe in reflectEarth.
  const toSun = new THREE.Vector3();
  const fillLight = new THREE.AmbientLight(0x9eaecb, 0.16);
  vehicleScene.add(key, bounce, fillLight);

  // Camera, catalog, analysis and scene configuration are usable before
  // the first texture arrives. Coalesce early changes by property, never
  // capture whole projects or replay an unbounded list of edits.
  let earth, meter, drawable=false;
  const pending = new Map();
  function setEarth(method,value){
    if(earth)earth[method](value);
    else pending.set(method,value);
  }
  camera.position.set(0, 0, 2.0);
  const ready = loadEarth(scene, renderer, compactEarth, time => worldVector(solarDirection(time, satellite, astronomy)).normalize(),reduced).then(async loaded=>{
    earth=loaded;
    meter=exposureMeter(earth.earthshine.reflectance);
    for(const [method,value] of pending)earth[method](value);
    pending.clear();
    await earth.prepare(camera,true);
    drawable=true;
  }).catch(error=>{
    canvas.dataset.earthQuality='failed';
    renderer.dispose();
    throw error;
  });
  if(!defer)await ready;

  let track;
  let previousTrack;
  let trackId;
  let trackVersion;
  let trackChange = 0;
  let width = 0, height = 0;
  let lastState,modelEpoch;
  const renderedCenter=new THREE.Vector3();
  let spacecraft;
  let descentStart;
  let lastCamera;
  let lastFrame = 0;
  let averagedFrame = 17;
  let targetInterval = 0;
  let ratioCheck = 0;
  const models = new Map();

  function useModel(key, craft) {
    if (spacecraft) vehicleScene.remove(spacecraft);
    spacecraft = craft;
    vehicleScene.add(craft);
    // A single resident vehicle is sufficient in reduced memory mode.
    models.delete(key);
    models.set(key, craft);
    if (models.size > (reduced ? 1 : 3)) {
      const oldest = models.keys().next().value;
      releaseSpacecraft(models.get(oldest));
      models.delete(oldest);
    }
  }

  const transfer = modelTransfer(async (key, bytes, signal, beforeUse) => {
    await ready;
    signal.throwIfAborted();
    const craft = await loadSpacecraft(key, earth, reduced, bytes);
    try {
      signal.throwIfAborted();
      // Prepare with the real lighting without changing the visible craft.
      await renderer.compileAsync(craft, vehicleCamera, vehicleScene);
      signal.throwIfAborted();
      if (beforeUse) {
        await beforeUse();
        signal.throwIfAborted();
      }
    } catch (error) {
      releaseSpacecraft(craft);
      throw error;
    }
    useModel(key, craft);
  });
  function prefetchModel(record) {
    const key = record && spacecraftFor(record).key;
    transfer.prefetch(models.has(key) ? null : key);
  }
  async function prepareModel(record,beforeUse) {
    const { key, label } = spacecraftFor(record);
    if (models.has(key)) {
      transfer.cancel();
      if (beforeUse) await beforeUse();
      useModel(key, models.get(key));
    } else await transfer.prepare(key,beforeUse);
    return label;
  }

  function drawEarth(sun, time, now, vehicleLight) {
    earth.setAtmosphereTime(time);
    const moon = moonAt(time);
    earth.moon.position.copy(moon.center);
    earth.moon.quaternion.copy(moon.orientation);
    const gain = meter.update(camera, sun, now, vehicleLight);
    earth.exposure.value = gain;
    // The separate ACES vehicle and site passes have their own fill lights.
    renderer.toneMappingExposure = 1.16 * Math.sqrt(gain);
    const visibility = segment(gain, 1.21, 2.17);
    stars.material.uniforms.visibility.value = visibility;
    stars.visible = stars.userData.enabled!==false && visibility > 0.001;
    renderer.render(scene, camera);
    const quality = earth.preview ? 'preview' : 'full';
    if (canvas.dataset.earthQuality !== quality) canvas.dataset.earthQuality = quality;
    earth.afterDraw();
  }

  function begin(earthView = false, continuous = false) {
    if (!continuous) meter?.reset();
    globe = earthView;
    camera.fov = CAMERA_FOV;
    camera.updateProjectionMatrix();
    stars.rotation.y = 0;
    attitude.reset();
    motion=null;passive=false;
    spacecraft?.userData.arrays.reset();
    if (globe) temporal.release();
    globeObjects.clear();
    orbitTrace.hide();
    earth?.earthshine.reset();
    shadowDirection.set(0, 0, 0);
    averagedFrame = 17;
    lowDetail = false;
    earth?.setLowDetail(false);
    chase.reset();
    descentStart = null;
    lastCamera = null;
    objects.clear();
    pendingRideFrame=null;
    lastFrame = 0;
  }

  function view() {
    if (globe) return { globe: true, localCustom: globeObjects.hasCustom };
    if (!lastCamera) return null;
    const basis = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(lastCamera.rotation).toArray();
    const tanY = Math.tan(CAMERA_FOV * DEGREES * 0.5);
    return {
      position: lastCamera.position.toArray(), forward: basis(0, 0, -1), right: basis(1, 0, 0), up: basis(0, 1, 0),
      tanX: tanY * camera.aspect, tanY,
    };
  }

  function setRecord(record) {
    if (!record) return;
    const version = record[16] ? JSON.stringify(record) : record.slice(2).join('/');
    if (record[0] === trackId && version === trackVersion) return;
    previousTrack = record[0] === trackId && !record[16] ? track : null;
    track = satelliteRecord(record, satellite);
    trackId = record[0];
    trackVersion = version;
    trackChange = performance.now();
    lastState = null;
    modelEpoch=undefined;
  }

  function resize() {
    const nextWidth = Math.max(1, canvas.clientWidth);
    const nextHeight = Math.max(1, canvas.clientHeight);
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    camera.aspect = width / height;
    vehicleCamera.aspect = camera.aspect;
    camera.updateProjectionMatrix();
    vehicleCamera.updateProjectionMatrix();
    // Three resizes width first. Shrink the previous tall buffer before
    // increasing width when switching from portrait to landscape.
    const ratio=renderer.getPixelRatio(),h=Math.floor(height*ratio);
    if(canvas.width<Math.floor(width*ratio)&&canvas.height>h)canvas.height=h;
    renderer.setSize(width, height, false);
  }

  let captureRatio;
  function adjustResolution(now, phase, interval) {
    if(captureRatio)return;
    const gap = now - lastFrame;
    lastFrame = now;
    if (targetInterval !== interval) {
      targetInterval = interval;
      averagedFrame = interval || 17;
      ratioCheck = now;
    }
    if (phase !== 'orbit' || gap > 225 || gap < 2) return;
    averagedFrame += (gap - averagedFrame) * 0.045;
    if (now - ratioCheck < 2400) return;
    const slow = averagedFrame > Math.max(27, interval * 1.33);
    const fast = averagedFrame < Math.max(18, interval * 1.08);
    const adjusted = clamp(pixelRatio + (slow ? -0.13 : fast ? 0.09 : 0), Math.min(maxRatio, 1), maxRatio);
    if (slow) lowDetail = true;
    else if (fast) lowDetail = false;
    earth.setLowDetail(lowDetail);
    ratioCheck = now;
    if (adjusted !== pixelRatio) {
      pixelRatio = adjusted;
      renderer.setPixelRatio(pixelRatio);
      stars.material.uniforms.pixelRatio.value = pixelRatio;
    }
  }

  function focusAt(observer, time, controls) {
    const focus = controls.selected && track ? rideState(track, observer, time, satellite, astronomy, sunAt) : null;
    if (focus) focus.id = trackId;
    return focus;
  }
  function projectSatellite(position) {
    const point = worldVector(position, 1 / EARTH_RADIUS_KM);
    if (earthBlocks(camera.position, point)) return null;
    point.project(camera);
    if (!(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= 1)) return null;
    return { x: (1 + point.x) * width / 2, y: (1 - point.y) * height / 2 };
  }
  // The nearby vehicle is rendered in a separate metre-scale pass. Test
  // that pass only for actual tap candidates, never once per catalog point
  // or once per animation frame.
  const picker=new THREE.Raycaster(undefined,undefined,vehicleCamera.near,vehicleCamera.far);
  function vehicleBlocks(x,y) {
    if (!vehicleDepth || !spacecraft) return false;
    picker.setFromCamera({x:2*x/width-1,y:1-2*y/height},vehicleCamera);
    return picker.intersectObject(spacecraft,true).some(({object})=>{
      for(let node=object;node;node=node.parent)if(!node.visible)return false;
      return object.material?.visible!==false;
    });
  }
  function lens(fov) {
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  function destinationCamera(pose) {
    landingCamera.copy(camera, false);
    landingCamera.position.copy(pose.position);
    landingCamera.quaternion.copy(pose.rotation);
    landingCamera.fov = pose.fov ?? CAMERA_FOV;
    landingCamera.updateProjectionMatrix();
    landingCamera.updateMatrixWorld(true);
    return landingCamera;
  }

  function renderGlobe(observer, time, phase, progress, controls, now, trails, interval, cloudLead) {
    resize();
    adjustResolution(now, phase, interval);
    const sun = worldVector(sunAt(time)).normalize();
    const fov = controls.sites?.selected ? CAMERA_FOV : globeFov(controls.zoom);
    const focus = focusAt(observer, time, controls);
    if (focus) controls.followFootprint?.(focus);
    const destinationPose = controls.stationPose??globePose(camera.aspect, controls);
    let pose = destinationPose, angle = fov;
    const trip = controls.trip;
    if (controls.approach && focus && phase === 'orbit') {
      const prep=controls.approach;
      pose=transferPose(prep.start,worldVector(focus.position,1/EARTH_RADIUS_KM),null,prep.progress,prep);
      angle=pose.fov;
    } else if (trip?.station) {
      const down = phase === 'returning' ? progress : 1-progress;
      pose = descentPose(trip.station,trip.start??destinationPose,new THREE.Vector3(0,1,0),down);
      angle = THREE.MathUtils.lerp(trip.start?.fov??fov,CAMERA_FOV,glide(down,0,.42));
    } else if (phase === 'departing') {
      const scale = 1 + .32 * (1-glide(progress,0,1));
      pose = {...destinationPose,position:destinationPose.position.clone().multiplyScalar(scale)};
    }
    lens(angle);
    camera.position.copy(pose.position);
    camera.quaternion.copy(pose.rotation);
    camera.updateMatrixWorld();
    const siteView = !trip?.station && controls.sites?.applyCamera(camera,now,reducedMotion.matches);
    stars.position.copy(camera.position);
    const distance = camera.position.length();
    stars.rotation.y = -controls.sidereal;
    const count = globeObjects.update(time, width, height, distance, controls.band, trails, controls.inertial, controls.instruments && focus,controls.display);
    let mark = null;
    orbitTrace.update(!controls.customTrace && focus && controls.instruments && controls.layers?.track!==false ? track : null, time, controls, now, width, height, reducedMotion.matches);
    if (focus && controls.instruments) {
      focus.frameSpeed = globeSpeed(focus, controls.inertial);
      mark = projectSatellite(focus.position);
    }
    lightning.update(sun, camera, height, pixelRatio, now);
    const destination = controls.stationPose?distance:globeDistance(camera.aspect, controls.targetZoom ?? controls.zoom);
    earth.update(sun, camera, height * pixelRatio, now, destination < 2.2, null, 0,
      siteView ? camera.position.length() : destination, cloudLead, siteView?.altitude,
      phase === 'departing' && !siteView ? destinationCamera({...destinationPose,fov}) : null,
      siteView ? camera.fov : globeFov(controls.targetZoom ?? controls.zoom));
    if (analysisLayer) {
      analysisLayer.group.visible=true;
      analysisLayer.update(time);
    }
    const footprint = earth.updateFootprint(focus,controls.instruments && controls.footprint);
    drawEarth(sun, time, now, 0);
    analysisLayer?.drawFields?.(renderer,camera,null,time,true);
    controls.sites?.render(renderer, loader, camera, width, height, now, sun, siteView, earth.siteSunlight);
    return { count, focus, mark, footprint };
  }

  function render(observer, time, phase, progress, controls, now, trails, interval = 0, accelerated = false) {
    if (!controls.steering) earth.useFullDetail();
    // The weather already advances at 1×. Add only the simulation's lead
    // so rate changes and buffering follow the same clock as the satellites.
    const cloudLead = accelerated ? time - Date.now() : 0;
    if (globe) return renderGlobe(observer, time, phase, progress, controls, now, trails, interval, cloudLead);
    if (!track) return null;
    const state = rideState(track, observer, time, satellite, astronomy, sunAt,profileOverride) ?? (track.custom ? null : lastState);
    if (!state) return null;
    lastState = state;
    const footprint = earth.updateFootprint(state,controls.instruments && controls.footprint);
    resize();
    const moving = !controls.capturing && phase === 'orbit' && movingCamera && !controls.manual && !reducedMotion.matches && lastFrame && !canvas.classList.contains('of-edit-source');
    const dt = moving ? clamp(now - lastFrame, 0, 150) / 1000 : 0;
    adjustResolution(now, phase, interval);

    const position = worldVector(state.position, 1 / EARTH_RADIUS_KM);
    const velocity = worldVector(state.track);
    if (previousTrack) {
      const amount = clamp((performance.now() - trackChange) / 1400, 0, 1);
      const previous = amount < 1 && rideState(previousTrack, observer, time, satellite, astronomy, sunAt);
      if (previous) {
        position.lerp(worldVector(previous.position, 1 / EARTH_RADIUS_KM), 1 - ease(amount));
        velocity.lerp(worldVector(previous.track), 1 - ease(amount));
      } else previousTrack = null;
    }

    const { mount, fill, arrays, span } = spacecraft.userData;
    const frame = localFrame(position, velocity);
    const sun = worldVector(state.sun).normalize();
    const sidereal = satellite.gstime(time / 86400000 + 2440587.5);
    stars.rotation.y = -sidereal;
    const command=profileOverride||state.guidance?.realized?state.guidance:analysisLayer?.bodyCommand?.(trackId,time)??state.guidance;
    const missionFrame=command?localFrame(worldVector(command.primary).negate(),worldVector(command.reference)):null;
    if(command?.realized)missionFrame.realized=true;
    // Free rotation follows simulation UTC exactly, including reverse and seeks.
    // The camera continues to orbit the center in its own orbital frame.
    const q=automatic&&motion?.sample(time,!!command);
    if(q){
      temeToWorld.setFromAxisAngle(spinPole,-sidereal).multiply(equator);
      spacecraft.quaternion.copy(temeToWorld).multiply(modelPose.fromArray(q));
    }else{
      if(passive)attitude.reset();
      spacecraft.quaternion.copy(attitude.update(frame, sun, sidereal, mount, now, time, missionFrame));
    }
    passive=!!q;
    arrays.update(spacecraft.quaternion, sun, now, passive);
    const display=controls.orbitStyle,degree=Math.PI/180;
    spacecraft.userData.originalScale??=spacecraft.scale.x;
    spacecraft.scale.setScalar(spacecraft.userData.originalScale*(display?.scale??1));
    if(display)spacecraft.quaternion.multiply(modelOffset.setFromEuler(modelEuler.set(display.roll*degree,display.pitch*degree,display.yaw*degree,'ZYX')));
    // Use the same oblate limb and finite solar disc as the analysis engine.
    // The scene maps ECEF (X,Y,Z) to (X,Z,-Y). Solar ephemerides are in AU.
    renderedCenter.copy(position).multiplyScalar(EARTH_RADIUS_KM);
    toSun.set(state.sun.x, state.sun.z, -state.sun.y).multiplyScalar(astronomy.KM_PER_AU).sub(renderedCenter);
    const light = sunlightFraction(renderedCenter.x, -renderedCenter.z, renderedCenter.y,
      toSun.x, -toSun.z, toSun.y);
    const distanceFromAxis = position.clone().cross(sun).length();
    const nearSunset = position.dot(sun) < 0 ? 1 - segment(distanceFromAxis, 1.0, 1.036) : 0;
    worldSpan.copy(span).applyQuaternion(spacecraft.quaternion);
    if (arrays.folding) {
      worldSpan.set(1, 0, 0).applyQuaternion(spacecraft.quaternion).cross(arrays.normal);
    }
    const shot = chase.update(frame, position.length(), worldSpan, arrays.normal, sun, light, dt);
    const ride = flightPose(position, velocity, camera.aspect, phase === 'departing' ? glide(progress,0,.96) : 1,
      shot.seconds, controls, fill, shot.bearing, frame);
    let pose = ride, destination;
    if (phase === 'boarding' || phase === 'pullback') {
      const trip = controls.trip;
      const wide = trip.start ?? {...globePose(camera.aspect,{...trip.home,sidereal}),fov:globeFov(trip.home.zoom)};
      pose = transferPose(wide,position,ride,phase === 'boarding'?progress:1-progress,trip);
      destination = phase === 'boarding' ? ride : wide;
    } else if (phase === 'returning') {
      descentStart ??= lastCamera ?? ride;
      const station = worldVector(state.local, 1 / EARTH_RADIUS_KM);
      pose = descentPose(station,descentStart,ride.forward,Math.max(0,(progress-.15)/.85));
      // Leave along the current line of sight before heading for the observer.
      // Keep pace with a fast craft until it has receded to a point.
      if (progress < .31) {
        const pull = ride.position.clone().sub(position).multiplyScalar(Math.pow(240,glide(progress,0,.30))).add(position);
        const radius = pose.position.length();
        pose.position.lerp(pull,1-glide(progress,.17,.31));
        if (pose.position.length() < Math.min(radius,1.003)) pose.position.setLength(Math.min(radius,1.003));
      }
    }
    lens(pose.fov??CAMERA_FOV);
    camera.position.copy(pose.position);
    camera.quaternion.copy(pose.rotation);
    lastCamera = { position: camera.position.clone(), rotation: camera.quaternion.clone() };
    camera.updateMatrixWorld();
    stars.position.copy(camera.position);

    vehicleCamera.position.copy(camera.position).sub(position).multiplyScalar(RADIUS_METERS);
    modelEpoch=time;
    vehicleCamera.quaternion.copy(camera.quaternion);
    toSun.normalize();
    key.position.copy(toSun).multiplyScalar(28);
    key.color.setRGB(1, 0.94 - 0.44 * nearSunset, 0.83 - 0.65 * nearSunset);
    key.intensity = light * 5.15;
    fillLight.intensity = 0.38 - 0.22 * light;
    bounce.position.copy(ride.radial).negate();
    bounce.color.copy(earth.earthshine.update(ride.radial, position.length(), sun, now));
    objects.enabled=controls.instruments&&controls.layers?.satellites!==false;
    // A worker can reply between rendering and a tap. Commit its new
    // positions, IDs and epoch together on the next draw.
    if (pendingRideFrame) {
      objects.set(pendingRideFrame);
      pendingRideFrame=null;
    }
    objects.update(time, sun, trails, pixelRatio, controls.display);
    lightning.update(sun, camera, height, pixelRatio, now);
    // While the lens is still turning down, stream the final shot. Don't
    // spend the first seconds of the pass loading where the camera was.
    if (phase === 'departing' && progress < .93)
      destination = flightPose(position, velocity, camera.aspect, 1, shot.seconds, controls, fill, shot.bearing, frame);
    const detail = phase !== 'returning' || progress < .47;
    // A ride destination already describes the final camera. A zoom target
    // would switch the tile planner to globe mode until the very last frame.
    const globeZoom = phase === 'pullback' ? destination.position.length() : undefined;
    earth.update(sun, camera, height * pixelRatio, now, detail, velocity, phase === 'orbit' ? (accelerated ? 75 : 18) : 0,
      globeZoom, cloudLead, undefined, destination ? destinationCamera(destination) : undefined, destination?.fov);
    if (analysisLayer) analysisLayer.group.visible=false;
    drawEarth(sun, time, now, light);
    vehicleDepth=vehicleCamera.position.lengthSq()<2350**2;
    if (vehicleDepth) {
      // The shadow camera is Sun-relative, independent of the viewing angle.
      // Reuse the depth map until a caster moves about half a shadow texel.
      if (key.castShadow && light > 0 && (toSun.distanceToSquared(shadowDirection) > 1e-6 ||
          shadowPose.angleTo(spacecraft.quaternion) > 0.001 || arrays.shadowDirty)) {
        key.shadow.needsUpdate = true;
        shadowDirection.copy(toSun);
        shadowPose.copy(spacecraft.quaternion);
        arrays.markShadow();
      }
      renderer.autoClear = false;
      renderer.clearDepth();
      temporal.draw(vehicleScene, vehicleCamera, spacecraft.quaternion, arrays.normal, now, light,
        !controls.capturing && smoothing && !lowDetail && phase === 'orbit' && Math.abs(controls.zoom) < 0.01);
      renderer.autoClear = true;
    }
    return { ...state, footprint };
  }

  // The map uses the shared clock, ephemeris, weather and visible atlas
  // pages without an offscreen globe pass or a second WebGL context.
  function renderMap(flat, mapView, observer, time, controls, now, trails, accelerated, focus = focusAt(observer,time,controls)) {
    resize();
    const sun = worldVector(sunAt(time)).normalize();
    earth.updateWeather(sun, now, accelerated ? time - Date.now() : 0);
    flat.detail.value = earth.mapAssets.updateDetail(mapView, pixelRatio, sun, now, flat.layers.night, earth.mapAssets.terrain.width);
    lightning.update(sun, camera, height, pixelRatio, now);
    if (focus) focus.frameSpeed = globeSpeed(focus, false);
    const radius = height / Math.max(1, mapView.width / 7);
    const count = globeObjects.update(time, width, height, radius, controls.band, trails && flat.layers.satellites, false, controls.instruments && focus,controls.display,true);
    flat.markers.visible = count > 0 && flat.layers.satellites;
    const footprint = earth.updateFootprint(focus,controls.instruments && controls.footprint);
    renderer.render(flat.scene, flat.camera);
    analysisLayer?.drawFields?.(renderer,flat.camera,mapView,time,true);
    return { focus, count, footprint };
  }

  // Auxiliary views render into a scissored part of the shared back buffer
  // before the primary frame. Never allocate another WebGL context or atlas.
  const aux=new THREE.PerspectiveCamera(CAMERA_FOV,1,camera.near,camera.far);
  let maxViewport;
  function compare(target,view,flat,map,now,time,mainLayers,equipment,capture){
    if (!flat) {
      earth.useFullDetail();
      earth.afterDraw();
    }
    const w=target.width,h=target.height;
    if(!w||!h||!canvas.width||!canvas.height)return;
    if(w>canvas.width||h>canvas.height){
      if(!capture)return;
      const gl=renderer.getContext();
      maxViewport??=gl.getParameter(gl.MAX_VIEWPORT_DIMS);
      if(w>maxViewport[0]||h>maxViewport[1])throw Error('Comparison exceeds the GPU viewport. Use fit with margins or a wider pane.');
    }
    const ratio=renderer.getPixelRatio(),before=renderer.getViewport(new THREE.Vector4());
    const oldScissor=renderer.getScissor(new THREE.Vector4()),test=renderer.getScissorTest();
    const pos=stars.position.clone(),oldStars=stars.visible;
    const mainGear=analysisLayer?.group.children.find(g=>g.userData.viewerEquipment);
    const gearVisible=mainGear?.visible;
    try{
      if(mainGear)mainGear.visible=false;
      if(equipment)scene.add(equipment);
      renderer.setScissorTest(true);
      if(flat){
        Object.assign(flat.layers,view.layers);
        flat.update(map,worldVector(sunAt(time)).normalize());flat.detail.value=0;
      }else{
        aux.aspect=w/h;aux.fov=globeFov(view.camera.zoom);aux.updateProjectionMatrix();
        const pose=globePose(aux.aspect,{...view.camera,sidereal:satellite.gstime(time/86400000+2440587.5),
          orbit:view.camera.rotation?new THREE.Quaternion().fromArray(view.camera.rotation):null});
        aux.position.copy(pose.position);aux.quaternion.copy(pose.rotation);aux.updateMatrixWorld();
        globeLayer.visible=false;
        stars.position.copy(aux.position);stars.visible=view.layers.stars;
        earth.moon.visible=view.layers.moon!==false;
        earth.setBorders(view.layers.borders);earth.setCloudVisibility(view.layers.clouds);
        const sun=worldVector(sunAt(time)).normalize();
        earth.setAtmosphereTime(time);
        const moon=moonAt(time);
        earth.moon.position.copy(moon.center);earth.moon.quaternion.copy(moon.orientation);
        earth.update(sun,aux,h,now,false,null,0,aux.position.length(),0,null,null,aux.fov);
      }
      // Preserve the full camera projection, including map shaders that
      // write clip coordinates directly. Shift the viewport past the
      // shared buffer and copy only the scissored rectangle on each pass.
      const out=target.getContext('2d'),cam=flat?flat.camera:aux;
      const crop=capture?.fit==='crop';
      const left=crop?Math.max(0,Math.floor((w-capture.width)/2)-2):0;
      const top=crop?Math.max(0,Math.floor((h-capture.height)/2)-2):0;
      if(capture)out.clearRect(0,0,w,h);
      for(let y=top;y<h-top;y+=canvas.height)for(let x=left;x<w-left;x+=canvas.width){
        const tw=Math.min(canvas.width,w-left-x),th=Math.min(canvas.height,h-top-y);
        renderer.setScissor(0,0,tw/ratio,th/ratio);
        renderer.setViewport(-x/ratio,(y+th-h)/ratio,w/ratio,h/ratio);
        renderer.render(flat?flat.scene:scene,cam);
        analysisLayer?.drawFields?.(renderer,cam,map,time,false);
        out.drawImage(canvas,0,canvas.height-th,tw,th,x,y,tw,th);
      }
      return aux;
    }finally{
      if(equipment)scene.remove(equipment);
      if(mainGear)mainGear.visible=gearVisible;
      if(!flat){
        globeLayer.visible=true;stars.position.copy(pos);stars.visible=oldStars;
        earth.moon.visible=mainLayers?.moon!==false;
        earth.setBorders(mainLayers?.borders??true);earth.setCloudVisibility(mainLayers?.clouds??true);
      }
      renderer.setViewport(before);renderer.setScissor(oldScissor);renderer.setScissorTest(test);
    }
  }
  return { prepareModel, prefetchModel, cancelModel:transfer.cancel, begin, setRecord, render, view, renderMap, focusAt, compare,
    ready, get drawable(){return drawable;},
    async fullQuality(){await ready;await earth.fullQuality();},
    rideDepth(w,h){
      if(globe||!vehicleDepth)return;
      guides??=rideDepthLayer(renderer,vehicleScene,vehicleCamera);
      guides.begin(w,h);
      return guides;
    },
    captureResolution(ratio){
      if(!ratio)guides?.release();
      const gl=renderer.getContext(),max=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
      if(ratio&&Math.max(canvas.clientWidth,canvas.clientHeight)*ratio>max)
        throw Error('The requested resolution exceeds this GPU’s '+max+' pixel render buffer.');
      if(ratio&&!captureRatio)captureRatio=pixelRatio;
      pixelRatio=ratio||captureRatio||pixelRatio;
      if(!ratio)captureRatio=undefined;
      renderer.setPixelRatio(pixelRatio);stars.material.uniforms.pixelRatio.value=pixelRatio;
      earth.setLowDetail(ratio?false:lowDetail);
      ratioCheck=performance.now();
    },
    graphicsSample(){return {pixelRatio,lowDetail,width:canvas.width,height:canvas.height,
      textures:renderer.info.memory.textures,geometries:renderer.info.memory.geometries};},
    setAnalysisLayer(layer) {
      if (analysisLayer) {
        scene.remove(analysisLayer.group);
        analysisLayer.dispose();
      }
      analysisLayer=layer;
      if (layer) scene.add(layer.group);
    },
    mapLayer: globeObjects.mapLayer,
    setCustomRecords: globeObjects.setCustomRecords,
    visitHeads: globeObjects.visitHeads,
    pickMap: globeObjects.pickMap,
    setObjects(snapshot) { if (globe) globeObjects.set(snapshot); else pendingRideFrame=snapshot; },
    pickRide(x,y,radius) {
      if(globe)return null;
      const id=objects.pick(camera,width,height,x,y,radius,vehicleBlocks);
      return id&&!vehicleBlocks(x,y)?id:null;
    },
    projectRide(id) { return globe?null:objects.project(camera,width,height,id); },
    pick(x, y, radius) { return catalogLayer.visible ? globeObjects.pick(camera, x, y, radius) : null; },
    pickEarth(x, y) { return pickEarth(camera, width, height, x, y); },
    projectEarth(point) { return projectEarth(camera, width, height, point); },
    projectSatellite,
    get pathCamera(){return camera;},
    ridePose(){
      if(!spacecraft||modelEpoch===undefined)return null;
      const fixed=v=>[v.x,-v.z,v.y];
      const axes=[0,1,2].map(i=>fixed(new THREE.Vector3().setComponent(i,1).applyQuaternion(spacecraft.quaternion)));
      return {time:modelEpoch,id:trackId,position:fixed(renderedCenter),axes};
    },
    setViewLayers(layers) {
      catalogLayer.visible = layers?.satellites ?? true;
      setEarth('setMoonVisibility',layers?.moon!==false);
      setEarth('setBorders',layers?.borders??true);
      stars.userData.enabled=layers?.stars??true;
      setEarth('setCloudVisibility',layers?.clouds??true);
    },
    locateAurora(time,sign,activity){
      const pole=new THREE.Vector3(...auroraPole).multiplyScalar(sign);
      const midnight=worldVector(sunAt(time)).negate().projectOnPlane(pole).normalize();
      const rho=.365+.153*activity;
      const aim=pole.multiplyScalar(Math.sqrt(1-rho*rho)).addScaledVector(midnight,rho);
      const aspect=canvas.clientWidth/canvas.clientHeight||1;
      return {yaw:Math.atan2(-aim.z,aim.x),pitch:Math.asin(aim.y),sun:aim.dot(worldVector(sunAt(time)).normalize()),
        zoom:Math.log(.53/(Math.min(1,aspect)*(globeDistance(aspect)-1)))};
    },
    locateClouds(time, shadows = false) {
      if(!earth)return null;
      const {flow,clouds,ocean} = earth.mapAssets;
      const point = shadows ? cloudShadowView(clouds, ocean, sunAt(time)) : movingCloudView(flow, clouds, sunAt(time));
      if (!point) return null;
      const aspect = canvas.clientWidth / canvas.clientHeight || 1;
      const distance = (shadows ? 0.072 : 0.082) / Math.min(1, aspect);
      return { ...point, zoom: Math.log(distance / (globeDistance(aspect) - 1)) };
    },
    locate(record, observer, time, fit = false, fill = .78) {
      const elements = satelliteRecord(record, satellite);
      const focus = rideState(elements, observer, time, satellite, astronomy, sunAt);
      if (!focus) return null;
      const position = worldVector(focus.position, 1 / EARTH_RADIUS_KM);
      let zoom = Math.max(0, Math.log(position.length() / 1.15));
      if (fit) {
        // A radial view centers the satellite but makes its orbit edge-on.
        // Tilt towards the plane normal and fit a sphere out to apogee.
        const normal = position.clone().cross(worldVector(focus.track)).normalize();
        const radius = Math.max(position.length(), 1 + elements.alta);
        // Pick the sunlit side of the plane. Keep low orbits face-on so
        // Earth obscures as little of their far side as possible.
        if (normal.dot(worldVector(focus.sun)) < 0) normal.negate();
        const tilt = THREE.MathUtils.smoothstep(radius, 1.1, 1.8);
        position.normalize().multiplyScalar(0.01 + 0.64 * tilt).add(normal);
        const aspect = canvas.clientWidth / canvas.clientHeight || camera.aspect;
        const tangent = Math.tan(CAMERA_FOV * DEGREES / 2) * Math.min(1, aspect);
        const distance = radius * Math.hypot(1, 1 / (fill * tangent));
        zoom = Math.log((distance - 1) / (globeDistance(aspect) - 1));
      }
      return { yaw: Math.atan2(-position.z, position.x), pitch: Math.asin(position.y / position.length()), zoom };
    },
    locateMoon(time, close) {
      const aspect = canvas.clientWidth / canvas.clientHeight || innerWidth / innerHeight;
      return moonOpening(moonAt(time).center, worldVector(sunAt(time)).normalize(), aspect, close);
    },
    globeStart(observer, time) {
      const sun = sunAt(time);
      const sunLon = Math.atan2(sun.y, sun.x);
      const delta = observer.longitude * DEGREES - sunLon;
      const offset = Math.atan2(Math.sin(delta), Math.cos(delta));
      return { pitch: observer.latitude * DEGREES * 0.72, yaw: sunLon + clamp(offset, -1.56, 1.56), zoom: 0 };
    },
    get track() { return track; },
    get mapAssets(){return earth?.mapAssets;},
    setCloudMode:value=>setEarth('setCloudMode',value),
    setAurora:value=>setEarth('setAurora',value),
    setCloudShadows:value=>setEarth('setCloudShadows',value),
    mapFlashes: lightning.active,
    setMapLightning: lightning.setMapEnabled,
    end() { temporal.release(); },
    setSmoothing(value) {
      smoothing = value;
      if (!smoothing) temporal.release();
    },
    get hasArrays() { return Boolean(spacecraft?.userData.arrays.count); },
    get rideMotion(){return motion;},
    setRideMotion(record,status,spec,time){
      motion=createRideMotion(record,status,spacecraft.userData.size,spec);
      motion.sample(time,!!track?.mission);
      return motion;
    },
    get autoNote() { return track?.mission?
      'Follows mission sequence attitude commands. Model turns are smoothed. Other modes override the display only.':
      attitudeNote(spacecraft?.userData.mount, this.hasArrays); },
    setAttitude(mode){
      automatic=mode==='auto';
      profileOverride=['auto','lvlh','solar','inertial'].includes(mode)?null:mode;
      attitude.setMode(profileOverride?'auto':mode);
    }, setLightning: lightning.setEnabled,
    setCameraMotion(value) { movingCamera = value; },
    get lightning() { return lightning.status; },
    setOverlays(value) { objects.enabled = value; setEarth('setBorders',value); },
    get weather() { return earth?.weather??{status:'checking'}; } };
}
