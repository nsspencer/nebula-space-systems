import * as THREE from 'three';

const pole = new THREE.Vector3(0, 1, 0);
const axisX = new THREE.Vector3(1, 0, 0);
const axisZ = new THREE.Vector3(0, 0, 1);
// Mounts convert each GLB's axes into the local orbital frame. In this frame
// +Y is zenith and -Z is along the horizontal velocity.
const deckDown = new THREE.Quaternion().setFromAxisAngle(axisX, Math.PI / 2);
const mounts = {
  station: new THREE.Quaternion().setFromAxisAngle(pole, Math.PI),
  tiangong: deckDown,
  bus: new THREE.Quaternion(),
  goes: new THREE.Quaternion().setFromAxisAngle(pole, Math.PI / 2)
    .multiply(new THREE.Quaternion().setFromAxisAngle(axisZ, Math.PI)),
  starlink: deckDown,
  nadirZ: deckDown,
  yaw: deckDown,
  hubble: new THREE.Quaternion(),
  xmm: new THREE.Quaternion(),
  radar: new THREE.Quaternion().setFromAxisAngle(pole, Math.PI / 2).multiply(deckDown),
  spin: new THREE.Quaternion(),
};

export function mountFor(key) {
  if (key === 'iss') return 'station';
  if (key === 'tiangong' || key === 'hubble') return key;
  if (key === 'xmm-newton') return 'xmm';
  if (key === 'sentinel-1') return 'radar';
  if (key === 'grab-1') return 'spin';
  if (key === 'satellite') return 'goes';
  if (key.startsWith('starlink-')) return 'starlink';
  if (/^(gps-|galileo-|glonass-|beidou-|iridium-next|globalstar-2|oneweb)/.test(key)) return 'yaw';
  if (/^(bus-|sentinel-|noaa21|metop|himawari|envisat|meteor-m2|earthcare|fengyun-3|pace|nisar)/.test(key)) return 'nadirZ';
  return 'bus';
}

export function attitudeNote(mount, articulated) {
  if (mount === 'station') return 'Earth pointing. Two truss joints and eight wing joints track the Sun. Zvezda’s panels turn on one axis.';
  if (mount === 'tiangong') return 'Earth pointing. The lab wings follow the Sun on two axes and the core arrays turn on one.';
  if (mount === 'spin') return 'The body spins about a steady axis. The solar cells stay fixed to the shell.';
  if (mount === 'hubble') return 'The telescope holds a sky target away from the Sun while its wings track sunlight.';
  if (mount === 'xmm') return 'The telescope holds a sky target with the fixed arrays facing the Sun.';
  if (mount === 'yaw' || mount === 'starlink') return 'The body turns about the Earth-facing axis so the wings can face the Sun.';
  return articulated ? 'Earth pointing. The arrays follow the Sun as far as their single axis allows.'
    : 'The model holds its orientation relative to the local horizon.';
}

export function localFrame(position, velocity) {
  const radial = position.clone().normalize();
  // The cross product removes the radial part of velocity on eccentric orbits.
  const side = velocity.clone().cross(radial).normalize();
  const forward = radial.clone().cross(side).normalize();
  return { radial, forward, side };
}

export function attitudeController() {
  const basis = new THREE.Matrix4();
  const target = new THREE.Quaternion();
  const pose = new THREE.Quaternion();
  const inertial = new THREE.Quaternion();
  const axis = new THREE.Vector3(), normal = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const previousShaft = new THREE.Vector3();
  let mode = 'auto', initialized = false, changed = false, last = 0, spinEpoch = 0;
  let yawLocked = false;

  function update(frame, sun, siderealAngle, mount, now, simulationTime = now, missionFrame = null) {
    // Ride-along camera axes remain orbital. The scheduled payload +Z
    // follows the model's mounted nadir face and payload +X faces forward.
    const scheduled = mode === 'auto' && missionFrame;
    const { radial, forward, side } = scheduled || frame;
    const dt = THREE.MathUtils.clamp((now - last) / 1000, 0, 0.15);
    const steering = !scheduled && mode === 'auto' && (mount === 'yaw' || mount === 'starlink');
    if (changed || !initialized) yawLocked = false;
    basis.makeBasis(side, radial, axis.copy(forward).negate());
    target.setFromRotationMatrix(basis).multiply(mounts[mount]);
    if (steering) {
      // Keep the payload at nadir, placing the array shaft normal to the
      // Sun/nadir plane. At orbital noon or midnight yaw can be undefined.
      axis.crossVectors(radial, sun);
      if (axis.lengthSq() < 1e-6) {
        axis.copy(axisX).applyQuaternion(initialized ? pose : target).projectOnPlane(radial);
        if (axis.lengthSq() < 1e-6) axis.copy(side);
      }
      axis.normalize();
      if (yawLocked) {
        // Rate-limit the yaw alone. A quaternion slew between complete poses
        // would lift the payload away from nadir during a noon/midnight turn.
        previousShaft.copy(axisX).applyQuaternion(pose).projectOnPlane(radial).normalize();
        if (previousShaft.lengthSq() > 0) {
          const yaw = Math.atan2(normal.crossVectors(previousShaft, axis).dot(radial), previousShaft.dot(axis));
          axis.copy(previousShaft).applyAxisAngle(radial, THREE.MathUtils.clamp(yaw, -dt * 0.85, dt * 0.85));
        }
      }
      normal.crossVectors(axis, radial);
      target.setFromRotationMatrix(basis.makeBasis(axis, radial, normal)).multiply(mounts[mount]);
    } else if (mode === 'inertial' || (!scheduled && mode === 'auto' && ['hubble', 'xmm', 'spin'].includes(mount))) {
      // Undo Earth rotation when capturing the reference, then express that
      // fixed inertial orientation in the rotating world on each frame.
      if (!initialized || changed) {
        if (mode === 'inertial' && initialized) target.copy(pose);
        if (mode === 'auto' && (mount === 'hubble' || mount === 'xmm')) {
          // Choose an illustrative fixed target perpendicular to sunlight.
          // Hubble looks along +Y with +Z cells. XMM's cells face +Y.
          normal.copy(radial).projectOnPlane(sun);
          if (normal.lengthSq() < 1e-6) normal.copy(forward).projectOnPlane(sun);
          normal.normalize();
          axis.crossVectors(normal, sun);
          target.setFromRotationMatrix(basis.makeBasis(axis, normal, sun));
          if (mount === 'xmm') target.multiply(deckDown);
        }
        inertial.setFromAxisAngle(pole, siderealAngle).multiply(target);
        spinEpoch = simulationTime;
      }
      target.setFromAxisAngle(pole, -siderealAngle).multiply(inertial);
      if (mode === 'auto' && mount === 'spin') {
        // Illustrative slow spin. No measured spin period accompanies a TLE.
        target.multiply(spin.setFromAxisAngle(pole, (simulationTime - spinEpoch) * Math.PI / 120000));
      }
    } else if (mode === 'solar') {
      // Manual body override. Hubble's optical axis must stay off the Sun.
      axis.copy(side).addScaledVector(sun, -side.dot(sun));
      if (axis.lengthSq() < 0.0001) {
        axis.copy(axisX).applyQuaternion(initialized ? pose : target);
        axis.addScaledVector(sun, -axis.dot(sun));
        if (axis.lengthSq() < 0.0001) axis.copy(forward);
      }
      axis.normalize();
      normal.crossVectors(axis, sun).normalize();
      axis.crossVectors(sun, normal);
      target.setFromRotationMatrix(basis.makeBasis(axis, sun, normal));
      if (mount === 'hubble') target.multiply(spin.setFromAxisAngle(axisX, -Math.PI / 2));
    }
    // Bound commanded slews while following normal orbital rotation exactly.
    if (!initialized || yawLocked || scheduled?.realized) pose.copy(target);
    else pose.rotateTowards(target, dt * 0.85);
    yawLocked = steering && pose.angleTo(target) < 1e-6;
    initialized = true;
    changed = false;
    last = now;
    return pose;
  }

  return {
    update,
    reset() { initialized = false; },
    setMode(value) {
      if (value === mode || !['auto', 'lvlh', 'solar', 'inertial'].includes(value)) return;
      mode = value;
      changed = true;
    },
  };
}

// Group only rigid, opaque parts that already share a material. Bake their
// transforms relative to the nearest solar joint, so the joint stays movable.
export function batchRigidParts(model, mergeGeometries) {
  model.updateMatrixWorld(true);
  const groups = new Map();
  model.traverse(part => {
    if (!part.isMesh || part.children.length || part.isSkinnedMesh || part.isInstancedMesh ||
        part.userData.arrayAxis || part.material.transparent || Array.isArray(part.material)) return;
    const geometry = part.geometry;
    if (geometry.attributes.position.normalized || geometry.groups.length ||
        Object.keys(geometry.morphAttributes).length || part.matrixWorld.determinant() <= 0) return;
    let root = part.parent;
    while (root !== model && !root.userData.arrayAxis) root = root.parent;
    const layout = Object.entries(geometry.attributes).map(([key, a]) =>
      [key, a.itemSize, a.normalized, a.array.constructor.name].join(':')).sort().join();
    const key = [root.id, part.material.id, !!geometry.index, layout].join('/');
    if (!groups.has(key)) groups.set(key, { root, parts: [] });
    groups.get(key).parts.push(part);
  });
  for (const { root, parts } of groups.values()) {
    if (parts.length < 2) continue;
    const inverse = root.matrixWorld.clone().invert();
    const geometries = parts.map(part =>
      part.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, part.matrixWorld)));
    const merged = mergeGeometries(geometries);
    if (!merged) continue;
    const [first] = parts;
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.onBeforeShadow = first.onBeforeShadow;
    for (const part of parts) part.removeFromParent();
    root.add(mesh);
  }
}

// The packed models store physical pivot positions, unit axes and the
// illuminated cell normals at rest. No geometry or texture work per frame.
export function solarArrays(model, key, center) {
  if (key === 'satellite') {
    // NASA's GOES-R already groups the wing, Sun sensors and brace, but its
    // origin is away from the gimbal. Preserve the authored rest transform.
    const brace = model.getObjectByName('arrayBrace');
    const pivot = new THREE.Group();
    pivot.name = 'SolarDrive';
    pivot.position.set(-0.074, -0.43, 1.10);
    pivot.userData = { arrayAxis: [0, 0, 1], arrayFace: [-0.199, -0.98, 0] };
    model.add(pivot);
    pivot.attach(brace);
  }
  const drives = [];
  model.traverse(node => {
    const { arrayAxis, arrayFace } = node.userData;
    if (!arrayAxis) return;
    const axis = new THREE.Vector3(...arrayAxis).normalize();
    const face = new THREE.Vector3(...arrayFace).normalize();
    const tangent = axis.clone().cross(face);
    // Parent trusses precede their wing bearings in the GLB hierarchy.
    const parent = drives.find(d => d.node === node.parent);
    drives.push({ node, axis, face, tangent, parent, local: new THREE.Vector3(), angle: 0 });
  });
  const inverse = new THREE.Quaternion();
  const bodySun = new THREE.Vector3();
  // A representative wing for framing. Use a main wing on either station,
  // including the truss rotation, instead of a service module's small array.
  const wing = drives.find(d => d.parent) ?? drives[0];
  const normal = wing ? new THREE.Vector3() : null;
  // The first Starlink's single long wing shifts the visual center as it folds.
  const offset = key === 'starlink-v1' ? center.clone().sub(drives[0].node.position) : null;
  let last = null;

  function update(body, sun, now, passive=false) {
    if (!drives.length) return;
    const step = last === null ? Infinity : THREE.MathUtils.clamp((now - last) / 1000, 0, 0.15) * 1.8;
    bodySun.copy(sun).applyQuaternion(inverse.copy(body).invert());
    for (const d of drives) {
      // Work in the actual, slewing parent's frame. Maximize the projected
      // irradiance, holding the previous angle when the Sun is along the shaft.
      d.local.copy(d.parent ? d.parent.local : bodySun);
      const x = d.local.dot(d.face), y = d.local.dot(d.tangent);
      if (passive) d.angle=0;
      else if (x * x + y * y > 1e-10) {
        let goal = Math.atan2(y, x);
        if (offset) goal = THREE.MathUtils.clamp(goal, -Math.PI / 2, Math.PI / 2);
        const diff = goal - d.angle;
        const turn = offset ? diff : Math.atan2(Math.sin(diff), Math.cos(diff));
        d.angle += THREE.MathUtils.clamp(turn, -step, step);
      }
      d.node.quaternion.setFromAxisAngle(d.axis, d.angle);
      if (d.node.userData.primary) d.local.applyAxisAngle(d.axis, -d.angle);
    }
    normal.copy(wing.face).applyQuaternion(wing.node.quaternion);
    if (wing.parent) normal.applyQuaternion(wing.parent.node.quaternion);
    normal.applyQuaternion(body);
    if (offset) {
      const hinge = drives[0].node;
      model.position.copy(offset).applyQuaternion(hinge.quaternion).add(hinge.position).negate();
    }
    last = passive?null:now;
  }

  return {
    update, count: drives.length, normal, folding: Boolean(offset),
    get shadowDirty() { return drives.some(d => Math.abs(d.angle - d.shadowAngle) > 0.001); },
    markShadow() { for (const d of drives) d.shadowAngle = d.angle; },
    reset() {
      last = null;
      for (const drive of drives) drive.angle = 0;
    },
  };
}
