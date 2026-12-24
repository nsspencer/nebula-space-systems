import * as THREE from 'three';
import { localFrame } from './orbit-attitude.mjs';

export const EARTH_RADIUS_KM = 6378.137;
export const RADIUS_METERS = EARTH_RADIUS_KM * 1000;
export const CAMERA_FOV = 48;
export const MIN_GLOBE_ZOOM = -8.35;
const LENS_START = -6.75;
// Normalize the nearby model scene to this radius for consistent clipping and shadows.
export const MODEL_RADIUS = 14;

// Measure only the first animation callback following a draw. A configured
// FPS cap or time we deliberately leave for the UI must not count as GPU lag.
// Give workers, input and transport callbacks a turn on overloaded machines.
export function studioFramePacer(){
  let lastDraw, misses=0, resume=0;
  return (now,idle,due)=>{
    if(!idle){
      lastDraw=undefined;misses=resume=0;
      return false;
    }
    if(lastDraw!==undefined){
      const gap=now-lastDraw;
      lastDraw=undefined;
      misses=gap>=100&&gap<2500?misses+1:0;
      if(misses>=2)resume=now+Math.min(800,gap*2);
    }
    if(now<resume)return true;
    if(due)lastDraw=now;
    return false;
  };
}
const DEGREES = Math.PI / 180;
const clamp = THREE.MathUtils.clamp;
const segment = THREE.MathUtils.smoothstep;
const opticalAxis = new THREE.Vector3(0, 0, 1);

// Center-weighted reflected light meter. Cast a sparse grid into the visible
// Earth, using thumbnail albedo instead of stalling WebGL for a pixel readback.
// Work in stops and respond faster to a bright sunrise than to darkness.
export function exposureMeter(reflectance = () => 0.23) {
  const eye = new THREE.Vector3(), ray = new THREE.Vector3(), normal = new THREE.Vector3();
  const scale = new THREE.Vector3(1, 6378.137 / 6356.752, 1);
  let sampled = -Infinity, last = -Infinity, target = 0, stops = 0;
  function meter(camera, sun, vehicleLight) {
    eye.copy(camera.position).multiply(scale);
    const c = eye.lengthSq() - 1;
    const lens = camera.projectionMatrix.elements;
    // Narrow the sampling cone when the globe occupies only a few pixels.
    const extent = c > 0 ? 1.1 / Math.sqrt(c) : Infinity;
    const hx = Math.min(1 / lens[0], extent), hy = Math.min(1 / lens[5], extent);
    let light = 0, weight = 0, field = 0;
    for (let j = -4; j <= 4; j++) for (let i = -6; i <= 6; i++) {
      const x = i / 6.5, y = j / 4.5;
      const w = 1 / (1 + 2 * (x*x + y*y));
      field += w;
      ray.set(x*hx, y*hy, -1).applyQuaternion(camera.quaternion).multiply(scale).normalize();
      const b = -ray.dot(eye), discriminant = b*b - c;
      if (b <= 0 || discriminant < 0) continue;
      normal.copy(eye).addScaledVector(ray, b - Math.sqrt(discriminant)).multiply(scale).normalize();
      const mu = normal.dot(sun);
      const daylight = segment(mu, -0.105, 0.24);
      light += w * daylight * (0.096 + Math.max(mu, 0) * (0.19 + 0.68 * reflectance(normal)));
      weight += w;
    }
    // Don't let a shrinking globe drive the exposure sky-high. Account
    // separately for the Sun, whose disk fits between the metering points.
    const earth = light / Math.max(weight, 0.075 * field);
    ray.copy(sun).multiply(scale).normalize();
    const along = Math.min(0, eye.dot(ray));
    const visible = segment(eye.lengthSq() - along*along, 0.994, 1.006);
    ray.copy(sun).transformDirection(camera.matrixWorldInverse);
    const edge = Math.max(Math.abs(ray.x * lens[0]), Math.abs(ray.y * lens[5]));
    const glare = visible * segment(-ray.z - edge, -0.24, 0.15);
    const level = Math.max(earth, 0.12 * vehicleLight) + 0.48 * glare;
    return clamp(0.43 * Math.log2(0.31 / (0.045 + level)), -0.68, 1.18);
  }
  return {
    reset() { sampled = last = -Infinity; },
    update(camera, sun, now, vehicleLight = 0) {
      const elapsed = now - last;
      if (now - sampled >= 96 || elapsed < 0) {
        target = meter(camera, sun, vehicleLight);
        sampled = now;
      }
      if (elapsed > 1500 || elapsed < 0) stops = target;
      else stops += (target - stops) * (1 - Math.exp(-elapsed / (target < stops ? 260 : 1040)));
      last = now;
      return 2 ** stops;
    },
  };
}

// Fit the low-orbit shell to the shorter side, including portrait screens.
// Adjust distance rather than the field of view so Earth stays the pivot.
export function globeDistance(aspect, zoom = 0) {
  const tangent = Math.tan(CAMERA_FOV * DEGREES / 2) * Math.min(aspect, 1);
  const base = Math.hypot(1, 1 / (tangent * 0.695));
  return clamp(1 + (base - 1) * Math.exp(Math.max(zoom, LENS_START)), 1.0028, 125);
}

// The globe pivots about the canvas center. Measure the largest centered
// circle clear of visible controls, including floating panel corners.
export function orbitFitFraction(rect, panels) {
  const half = Math.min(rect.width, rect.height) / 2;
  if (!(half > 0)) return .78;
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  let radius = .78 * half;
  for (const p of panels) {
    if (!p.width || !p.height) continue;
    const distance = Math.hypot(Math.max(p.left - x, x - p.right, 0),
      Math.max(p.top - y, y - p.bottom, 0));
    // A modal over the pivot cannot be cleared by dollying the camera.
    if (distance > 0) radius = Math.min(radius, distance - Math.min(14, distance * .1));
  }
  return radius / half;
}

// Keep the eye above mountains and the cloud shell. Continue the same
// exponential ground scale with a narrower lens beyond the last dolly stop.
export function globeFov(zoom = 0) {
  if (zoom >= LENS_START) return CAMERA_FOV;
  const scale = Math.exp(Math.max(zoom, MIN_GLOBE_ZOOM) - LENS_START);
  return 2 * Math.atan(Math.tan(CAMERA_FOV * DEGREES / 2) * scale) / DEGREES;
}

const north = new THREE.Vector3(0, 1, 0);
const polarSquared = (6356.752 / EARTH_RADIUS_KM) ** 2;
export function globeRotation(yaw, pitch) {
  // Only named viewpoints and legacy bookmarks start north-up.
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw + Math.PI/2, 0, 'YXZ'));
}

// Rotate about the screen's current axes. The same quaternion moves the eye
// and its up vector, so there is no pole at which a drag becomes a spin.
export function orbitControl({floor} = {}) {
  const current = new THREE.Quaternion(), target = new THREE.Quaternion();
  const axis = new THREE.Vector3(), delta = new THREE.Quaternion();
  const back = new THREE.Vector3(), corrected = new THREE.Vector3();
  function aim(rotation, instant = false) {
    target.copy(rotation).normalize();
    if (instant) current.copy(target);
  }
  function drag(dx, dy) {
    const angle = Math.hypot(dx,dy);
    if (!angle) return;
    axis.set(-dy/angle,-dx/angle,0);
    target.multiply(delta.setFromAxisAngle(axis,angle)).normalize();
    // Ground objects alone have a lower boundary. Project back onto the
    // local horizon without changing the roll carried across the zenith.
    if (floor != null) aboveGround(target);
  }
  function aboveGround(q) {
    back.copy(opticalAxis).applyQuaternion(q);
    if (back.y >= floor) return;
    corrected.set(back.x,0,back.z);
    if (corrected.lengthSq() < 1e-20) corrected.set(0,0,1);
    corrected.setLength(Math.sqrt(1-floor*floor)).y = floor;
    q.premultiply(delta.setFromUnitVectors(back,corrected)).normalize();
  }
  function follow(amount) {
    if (amount >= 1 || Math.abs(current.dot(target)) >= 1 - Number.EPSILON) current.copy(target);
    else current.slerp(target,amount);
    if (floor != null) aboveGround(current);
  }
  function rebase(angle) {
    delta.setFromAxisAngle(north,angle);
    current.premultiply(delta);
    target.premultiply(delta);
  }
  function rebased(angle){
    return new THREE.Quaternion().setFromAxisAngle(north,angle).multiply(current);
  }
  // Parallel transport the current screen basis along the shortest arc.
  // Using the geodetic surface position (not its normal) keeps the picked
  // subpoint centered at the narrowest lens, even across a pole in ECI.
  function aimSubpoint({latitude,longitude}, sidereal = 0) {
    const lat = latitude * DEGREES, lon = longitude * DEGREES + sidereal;
    const h = Math.cos(lat);
    axis.set(h * Math.cos(lon), Math.sin(lat) * polarSquared, -h * Math.sin(lon)).normalize();
    back.copy(opticalAxis).applyQuaternion(current);
    if (back.dot(axis) < -1 + 1e-10) {
      // An antipodal time jump has no unique arc. Keep screen-up fixed.
      current.multiply(delta.setFromAxisAngle(north, Math.PI));
      back.negate();
    }
    current.premultiply(delta.setFromUnitVectors(back,axis)).normalize();
    target.copy(current);
  }
  return {current,aim,aimSubpoint,drag,follow,rebase,rebased,reset:(instant=false)=>aim(delta.identity(),instant)};
}

export function globePose(aspect, controls) {
  const rotation = controls.orbit?.clone() ?? globeRotation(controls.yaw,controls.pitch);
  if (controls.inertial) rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(north,-controls.sidereal));
  const back = opticalAxis.clone().applyQuaternion(rotation);
  const distance = globeDistance(aspect,controls.zoom);
  if (controls.followFootprint) {
    // aimSubpoint puts the surface point on the radial camera axis. On an
    // ellipsoid the spacecraft lies along the local normal instead. Pivot
    // around that point so both stay centered, retaining range and roll.
    const normal = new THREE.Vector3(back.x, back.y / polarSquared, back.z);
    const radius = 1 / Math.sqrt(back.dot(normal));
    normal.normalize();
    rotation.premultiply(new THREE.Quaternion().setFromUnitVectors(back, normal));
    return { position: back.multiplyScalar(radius).addScaledVector(normal, distance - radius), rotation };
  }
  return { position: back.multiplyScalar(distance), rotation };
}

function orientation(direction, up) {
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), direction, up));
}

function tangent(vector, radial) {
  return vector.clone().addScaledVector(radial, -vector.dot(radial)).normalize();
}

// Select a three-quarter view from the local horizon. Keep the main span
// readable and aim for an illuminated face without looking into the Sun.
// Score a few bearings each second. Never rotate the vehicle for composition.
export function chaseCamera() {
  const eye = new THREE.Vector3();
  const shot = { bearing: 0, seconds: 0 };
  let next = 0, target = 0, rate = 0, initialized = false;
  function update(frame, distance, span, panel, sun, light, dt) {
    if (initialized && dt <= 0) return shot;
    shot.seconds += dt;
    if (!initialized || shot.seconds >= next) {
      const { radial, forward, side } = frame;
      const horizon = Math.acos(clamp(1 / distance, 0, 1));
      const tilt = Math.min(1.50, horizon + 0.13);
      const far = segment(horizon, 0.86, 1.42);
      let bestScore = -Infinity, best = 0;
      for (let i = 0; i < 32; i++) {
        const a = i * Math.PI / 16;
        eye.copy(forward).multiplyScalar(-Math.cos(a)).addScaledVector(side, Math.sin(a));
        const vertical = Math.abs(eye.dot(span));
        eye.multiplyScalar(Math.cos(tilt)).addScaledVector(radial, Math.sin(tilt));
        const phase = eye.dot(sun);
        const face = panel ? eye.dot(panel) : 0;
        const foreshortening = Math.abs(eye.dot(span));
        const continuity = initialized ? 0.35 * Math.cos(a - shot.bearing) : 0;
        const depth = -1.85 * (foreshortening - 0.30) ** 2 - far * 0.55 * vertical ** 2;
        const glass = 1.13 * Math.abs(face) + 0.40 * face * light;
        const illumination = light * (0.36 * phase - 0.32 * segment(phase, 0.89, 1.0));
        const score = depth + glass + illumination + continuity;
        if (score > bestScore) { bestScore = score; best = a; }
      }
      if (!initialized) shot.bearing = best;
      // Unwrap relative to the current bearing to cross north without a spin.
      const delta = best - shot.bearing;
      target = shot.bearing + Math.atan2(Math.sin(delta), Math.cos(delta));
      next = shot.seconds + 0.6;
      initialized = true;
    }
    const desiredRate = clamp((target - shot.bearing) * 0.35, -0.062, 0.062);
    rate += (desiredRate - rate) * (1 - Math.exp(-dt * 1.3));
    shot.bearing += rate * dt;
    return shot;
  }
  return {
    update,
    reset() { initialized = false; shot.seconds = next = rate = 0; },
  };
}

export function flightPose(position, track, aspect, progress, seconds, controls, fill, bearing = 0.51, frame = localFrame(position, track)) {
  const { radial, forward, side } = frame;
  const horizon = Math.acos(clamp(1 / position.length(), 0, 1));
  const distant = segment(horizon, 0.86, 1.42);
  const drift = Math.sin(seconds * 0.092);
  const down = clamp(horizon + (7.4 + 2.8 * Math.sin(seconds * 0.132)) * DEGREES, 12 * DEGREES, 87 * DEGREES);
  const tiltDown = THREE.MathUtils.lerp(down, 85 * DEGREES, distant);
  const rotationProgress = segment(progress, 0.46, 1);
  const tilt = THREE.MathUtils.lerp(-23 * DEGREES, tiltDown, rotationProgress) + controls.pitch;
  const azimuth = bearing + 0.29 * drift + 0.07 * Math.sin(seconds * 0.053) + controls.yaw;
  const heading = forward.clone().multiplyScalar(Math.cos(azimuth)).addScaledVector(side, -Math.sin(azimuth));

  // Orbit the center of the model in its local orbital frame. The analytic
  // up vector stays perpendicular to the sightline even directly over a pole.
  const direction = heading.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(radial, -Math.sin(tilt));
  const up = heading.multiplyScalar(Math.sin(tilt)).addScaledVector(radial, Math.cos(tilt));
  const rotation = orientation(direction, up);
  const bank = (-0.115 + 0.052 * Math.sin(seconds * 0.097)) * rotationProgress * (1 - segment(horizon, 0.70, 1.22));
  rotation.multiply(new THREE.Quaternion().setFromAxisAngle(opticalAxis, bank));
  if (controls.orbit) rotation.multiply(controls.orbit);

  // Fit the sphere in the narrower screen dimension at every viewing angle.
  const dolly = 1 + 0.042 * (1 - Math.cos(seconds * 0.118));
  const halfAngle = Math.atan(Math.tan(CAMERA_FOV * DEGREES / 2) * Math.min(1, aspect) * Math.min(0.94, fill * dolly));
  const standOff = MODEL_RADIUS * Math.max(1.25, Math.exp(controls.zoom) / Math.sin(halfAngle));
  const distance = standOff * (1 + 16 * (1 - segment(progress, 0.17, 0.51)) ** 2) / RADIUS_METERS;
  const offset = opticalAxis.clone().applyQuaternion(rotation);
  return { position: position.clone().addScaledVector(offset, distance), rotation, radial, forward, side };
}

// All transfers use the same clock, independent of the display refresh rate.
// Ignore the setup frame and limit the amount of a transition lost to a
// first-use shader compile. Long gaps still finish on a bounded wall clock.
export function advanceFlight(move, now, reduced = false) {
  if (reduced || !move.duration) return 1;
  if (move.last == null) {
    move.last = now;
    move.elapsed = (move.headStart??0)*move.duration;
    move.start = now-move.elapsed;
    return move.elapsed/move.duration;
  }
  const dt = Math.max(0, now - move.last);
  move.last = now;
  move.elapsed += Math.min(dt, 80);
  const elapsed = Math.max(move.elapsed, now - move.start - Math.min(270, move.duration * .2));
  return Math.min(1, elapsed / move.duration);
}

export const glide = THREE.MathUtils.smootherstep;
const identity = new THREE.Quaternion();
function arcBetween(from, to, fallback) {
  const cross = from.clone().cross(to);
  const angle = Math.atan2(cross.length(), from.dot(to));
  // At the antipode an arbitrary tiny lateral error mustn't decide the route.
  if (cross.lengthSq() < 1e-18) cross.copy(fallback).projectOnPlane(from);
  if (cross.lengthSq() < 1e-18) cross.set(Math.abs(from.x)<.9?1:0,Math.abs(from.x)<.9?0:1,0).projectOnPlane(from);
  return new THREE.Quaternion().setFromAxisAngle(cross.normalize(), angle);
}

// Keep a consistent rotation branch when the target crosses the 180° seam.
// Re-choosing the shortest quaternion independently per frame flips the roll.
function partial(q, u, memory) {
  if (q.dot(memory.previous ?? identity) < 0) q.set(-q.x,-q.y,-q.z,-q.w);
  memory.previous = q.clone();
  const length = Math.hypot(q.x,q.y,q.z);
  if (length < 1e-12) return new THREE.Quaternion();
  const angle = Math.atan2(length,q.w)*u, s = Math.sin(angle)/length;
  return q.set(q.x*s,q.y*s,q.z*s,Math.cos(angle));
}

// One route in both directions. Travel along Earth's surface normal first,
// then pivot around the moving craft as the remaining distance drops from
// thousands of km to metres. No chord through Earth or switch of up vectors.
export function transferPose(wide, position, ride, t, memory = {}) {
  const origin = wide.position.clone().normalize(), radial = position.clone().normalize();
  const arc = memory.arc ??= arcBetween(origin, radial, new THREE.Vector3(0,1,0).applyQuaternion(wide.rotation));
  const initial = memory.initial ??= radial.clone();
  const drift = arcBetween(initial, radial, ride?.forward??origin);
  const travel = glide(t,0,.48);
  const turn = identity.clone().slerp(arc,travel).premultiply(identity.clone().slerp(drift,travel));
  const ray = origin.clone().applyQuaternion(turn);
  const rotation = turn.multiply(wide.rotation);
  if(ride) {
    const final = drift.multiply(arc).multiply(wide.rotation);
    const offset = final.invert().multiply(ride.rotation);
    rotation.multiply(partial(offset,glide(t,.33,.94),memory));
  }
  const start = wide.position.length(), radius = position.length();
  const range = Math.max(start-radius, .25 + .55*(1-arc.w));
  // The first quarter is independent of the model. It can run while the
  // selected GLB, shaders and final framing are still being prepared.
  const near = THREE.MathUtils.lerp(40/RADIUS_METERS,ride?.position.distanceTo(position)??40/RADIUS_METERS,glide(t,.26,.63));
  const zoom = glide(t,.025,.99);
  // Bring the model into view early enough to read its shape as the
  // horizon rolls into place, with zero velocity at both ends.
  const distance = range * Math.pow(near/range, zoom + .38*zoom*zoom*(1-zoom));
  // At street scale, gain clearance before sweeping across the globe.
  // Let the rise lead the lateral turn so the lens never skims the surface.
  const lift = (1-glide(t,0,.20)) * (start-radius-range);
  const eye = ray.multiplyScalar(radius + lift + distance);
  const back = opticalAxis.clone().applyQuaternion(rotation);
  // Blend out the radial constraint once close enough to orbit the model,
  // including manually rolled or inverted ride cameras.
  const pivot = glide(t,.38,.57);
  eye.lerp(position.clone().addScaledVector(back,distance),pivot);
  const floor = Math.min(1.0028,start,radius);
  if (eye.length() < floor) eye.setLength(floor);
  const fov = THREE.MathUtils.lerp(wide.fov ?? CAMERA_FOV,CAMERA_FOV,glide(t,0,.36));
  return {position:eye, rotation, fov};
}

export function descentPose(station, start, track, progress) {
  const nadir = station.clone().normalize(), startUp = start.position.clone().normalize();
  const arc = arcBetween(startUp,nadir,track);
  const movement = glide(progress,0,.96);
  const turn = identity.clone().slerp(arc,movement);
  const radial = startUp.clone().applyQuaternion(turn);
  // Use the ellipsoid radius along the current ray, not the final latitude.
  const surface = n => 1 / Math.sqrt(1 + n.y*n.y*(1/polarSquared - 1));
  const height = Math.max(1e-8,start.position.length()-surface(startUp));
  const terminal = Math.max(.003,station.length()-surface(nadir)+.0013);
  const range = height*Math.pow(terminal/height,glide(progress,.09,1));
  const position = radial.clone().multiplyScalar(surface(radial)+range);
  const up = tangent(north,nadir);
  if (up.lengthSq() < 1e-6) up.copy(tangent(new THREE.Vector3(0,0,-1),nadir));
  // Interpolate between two fixed orientations in a transported frame.
  // A per-frame course is undefined at the station and can invert the horizon.
  const end = arc.invert().multiply(orientation(nadir,up));
  const rotation = turn.multiply(start.rotation.clone().slerp(end,glide(progress,.16,.94)));
  return {position,rotation};
}
