// Live intervals only. Each catalog starts a fresh dictionary, with descriptive
// fields sent once when a satellite first enters the observer's horizon band.
// The numeric buffers move between threads and can be returned after expiry.
const STRIDE = 11;

function reserve(Type, length, spare) {
  if (spare && spare.byteLength >= length * Type.BYTES_PER_ELEMENT) return new Type(spare, 0, length);
  return new Type(new ArrayBuffer(Math.ceil(length / 1024) * 1024 * Type.BYTES_PER_ELEMENT), 0, length);
}

export function skyEncoder() {
  const seen = new Map();
  return (frame, spare) => {
    const definitions = [];
    const heads = reserve(Float64Array, frame.points.length * STRIDE, spare?.[0]);
    let length = 0;
    for (const path of frame.paths) if (!path.future) length += path.points.length * 3;
    const knots = reserve(Float32Array, length, spare?.[1]);
    for (let i = 0; i < frame.points.length; i++) {
      const p = frame.points[i];
      let entry = seen.get(p.id);
      if (!entry) {
        entry = { index: seen.size, offset: 0 };
        seen.set(p.id, entry);
        const { id, name, owner, type, purposes, orbit } = p;
        definitions.push({ id, name, owner, type, purposes, orbit });
      }
      const k = entry.offset = i * STRIDE;
      heads[k] = entry.index;
      heads[k + 1] = p.x;
      heads[k + 2] = p.y;
      heads[k + 3] = p.elevation;
      heads[k + 4] = p.range;
      heads[k + 5] = p.rangeRate;
      heads[k + 6] = p.speed;
      heads[k + 7] = p.apparentSpeed;
      heads[k + 8] = Number(p.sunlit) + 2 * Number(p.old);
      heads[k + 9] = heads[k + 10] = 0;
    }
    let cursor = 0, future;
    for (const path of frame.paths) {
      if (path.future) {
        future = path.points;
        continue;
      }
      const k = seen.get(path.target.id).offset;
      heads[k + 9] = cursor;
      for (const point of path.points) {
        knots[cursor++] = point[0];
        knots[cursor++] = point[1];
        knots[cursor++] = point[2];
      }
      heads[k + 10] = cursor;
    }
    return { time: frame.time, total: frame.total, selected: frame.featured?.id,
      heads, knots, definitions, future, bodies: frame.bodies,...(frame.guideRecord&&{guideRecord:frame.guideRecord}) };
  };
}

export function decodeSky(packet, dictionary) {
  const { time, total, heads, knots, selected, future, bodies } = packet;
  for (const entry of packet.definitions) dictionary.push(entry);
  const points = [], paths = [];
  let featured;
  for (let k = 0; k < heads.length; k += STRIDE) {
    const meta = dictionary[heads[k]];
    const point = {
      id: meta.id, name: meta.name, owner: meta.owner, type: meta.type, purposes: meta.purposes, orbit: meta.orbit,
      x: heads[k + 1], y: heads[k + 2], elevation: heads[k + 3], range: heads[k + 4],
      rangeRate: heads[k + 5], speed: heads[k + 6], apparentSpeed: heads[k + 7],
      sunlit: Boolean(heads[k + 8] & 1), old: Boolean(heads[k + 8] & 2),
    };
    points.push(point);
    if (point.id === selected) featured = point;
    if (heads[k + 10]) paths.push({ target: point, coords: knots.subarray(heads[k + 9], heads[k + 10]) });
  }
  if (future && featured) paths.push({ target: featured, points: future, future: true, focus: true });
  return { time, total, points, paths, featured, bodies, buffers: [heads.buffer, knots.buffer],
    ...(packet.guideRecord&&{guideRecord:packet.guideRecord}) };
}
