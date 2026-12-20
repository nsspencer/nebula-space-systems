// Estimate motion on the native, north-first 20 samples/degree scans before
// mosaicking. Each instrument has its own clock and viewing geometry.
const PX = 20;
const HOUR = 3600000;
const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));

// Locate a patch of the newer image in the older one. A normalized score
// tolerates local brightness changes. Ignore void pixels at the disk edge.
function match(current, previous, width, center, rx, ry) {
  let sum = 0, sum2 = 0;
  for (let j = -12; j <= 12; j += 3) {
    for (let i = -12; i <= 12; i += 3) {
      const v = current[center + j * width + i];
      if (!v) return;
      sum += v;
      sum2 += v * v;
    }
  }
  const variance = sum2 - sum * sum / 81;
  if (variance < 81 * 9 * 9) return;

  function correlation(x, y) {
    let total = 0, squared = 0, product = 0;
    const shift = y * width + x;
    for (let j = -12; j <= 12; j += 3) {
      const start = center + j * width;
      for (let i = start - 12; i <= start + 12; i += 3) {
        const v = previous[i + shift];
        if (!v) return -1;
        total += v;
        squared += v * v;
        product += current[i] * v;
      }
    }
    const spread = squared - total * total / 81;
    return spread < 81 * 25 ? -1 : (product - sum * total / 81) / Math.sqrt(variance * spread);
  }

  let best = correlation(0, 0), dx = 0, dy = 0;
  let second = -1, sx = 0, sy = 0;
  function search(x, y, w, h, step) {
    for (let j = y - h; j <= y + h; j += step) {
      for (let i = x - w; i <= x + w; i += step) {
        const score = correlation(i, j);
        if (score > best) {
          if (step > 1) { second = best; sx = dx; sy = dy; }
          best = score; dx = i; dy = j;
        } else if (step > 1 && score > second && (i !== dx || j !== dy)) {
          second = score; sx = i; sy = j;
        }
      }
    }
  }
  search(0, 0, rx, ry, 3);
  search(dx, dy, 2, 2, 1);
  if (best < 0.995 && second > best - 0.22) search(sx, sy, 2, 2, 1);
  if (best < 0.60) return;
  // Subpixel peak location matters when successive scans are 10 minutes apart.
  function peak(a, b) {
    const curve = 2 * best - a - b;
    return curve > 0.001 && a > -1 && b > -1 ? clamp((b - a) * 0.5 / curve, -0.5, 0.5) : 0;
  }
  return { x: dx + peak(correlation(dx - 1, dy), correlation(dx + 1, dy)),
    y: dy + peak(correlation(dx, dy - 1), correlation(dx, dy + 1)),
    weight: clamp((best - 0.60) / 0.32) ** 2 };
}

export function trackSector(scan, prior) {
  const { data, width, time, west, name } = scan;
  const hours = (time - prior?.time) / HOUR;
  if (!(hours >= 5 / 60 && hours <= 0.5) || prior.data?.length !== data.length) return null;
  const cols = width / PX, rows = data.length / width / PX;
  const tracked = [];
  const ry = 3 * Math.ceil(2.4 * PX * hours / 3);
  for (let y = 0; y < rows; y++) {
    const lat = rows / 2 - y - 0.5;
    if (Math.abs(lat) > 72) continue;
    const cosine = Math.cos(lat * Math.PI / 180);
    const rx = 3 * Math.ceil(ry / cosine / 3);
    const cy = y * PX + PX / 2;
    if (cy < ry + 15 || cy >= rows * PX - ry - 15) continue;
    for (let x = 0; x < cols; x++) {
      const cx = x * PX + PX / 2;
      if (cx < rx + 15 || cx >= width - rx - 15) continue;
      const result = match(data, prior.data, width, cy * width + cx, rx, ry);
      if (!result) continue;
      // Reverse the backward match and flip the raster's y axis to north.
      const vx = -result.x / (hours * PX), vy = result.y / (hours * PX);
      if (Math.hypot(vx * cosine, vy) > 2.5) continue;
      tracked.push({ x: x + west + 180, y: 90 + lat - 0.5, vx, vy, weight: result.weight });
    }
  }
  return { name, time, from: prior.time, tracked };
}

// Blend the overlap between satellite disks, then suppress isolated vectors
// by measuring agreement with a local consensus. Wrapping keeps the velocity
// continuous at the antimeridian. No evidence means no displacement.
export function motionGrid(fields, epoch) {
  const width = 360, height = 180;
  const cells = new Float32Array(width * height * 4);
  for (const { tracked, time } of fields) {
    for (const { x, y, vx, vy, weight } of tracked) {
      const i = (y * width + x) * 4;
      cells[i] += weight * vx;
      cells[i + 1] += weight * vy;
      cells[i + 2] += weight * (epoch - time) / 60000;
      cells[i + 3] += weight;
    }
  }
  const out = new Uint8Array(width * height * 4);
  let count = 0;
  for (let y = 0; y < height; y++) {
    const cos = Math.cos((y - 89.5) * Math.PI / 180);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      out[i] = out[i + 1] = 128;
      if (y < 18 || y >= 162) continue;
      let vx = 0, vy = 0, lag = 0, total = 0;
      // Recenter twice. A single pass around the raw mean would damp a
      // coherent cluster if one repeated feature matched in the wrong place.
      for (let pass = 0; pass < 3; pass++) {
        const mx = vx, my = vy;
        vx = vy = lag = total = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const j = ((y + dy) * width + (x + dx + width) % width) * 4;
            const w = cells[j + 3];
            if (w < 0.01) continue;
            const error = pass ? ((cells[j] / w - mx) * cos) ** 2 + (cells[j + 1] / w - my) ** 2 : 0;
            const scale = 1 / ((1 + dx * dx + dy * dy) ** 1.6 * (1 + error * 12));
            vx += cells[j] * scale;
            vy += cells[j + 1] * scale;
            lag += cells[j + 2] * scale;
            total += w * scale;
          }
        }
        if (total < 0.12) break;
        vx /= total;
        vy /= total;
        lag /= total;
      }
      if (total < 0.12) continue;
      const strength = clamp((total - 0.12) / 0.7);
      out[i] = clamp(Math.round(128 + vx * strength * 16), 0, 255);
      out[i + 1] = clamp(Math.round(128 + vy * strength * 16), 0, 255);
      out[i + 2] = Math.round(lag);
      out[i + 3] = Math.round(255 * strength);
      count++;
    }
  }
  if (!count) return null;
  // An abrupt velocity change across one degree can fold the image over
  // itself by the end of the hour. Taper uncertain motion over a short
  // distance while keeping the observation age independent of speed.
  const smoothed = out.slice();
  const kernel = [1, 4, 6, 4, 1];
  for (let y = 18; y < height - 18; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let east = 0, north = 0, lag = 0, confidence = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const k = kernel[dy + 2] * kernel[dx + 2];
          const j = ((y + dy) * width + (x + dx + width) % width) * 4;
          east += out[j] * k;
          north += out[j + 1] * k;
          lag += out[j + 2] * out[j + 3] * k;
          confidence += out[j + 3] * k;
        }
      }
      smoothed[i] = Math.round(east / 256);
      smoothed[i + 1] = Math.round(north / 256);
      if (confidence) smoothed[i + 2] = Math.round(lag / confidence);
      smoothed[i + 3] = Math.round(confidence / 256);
    }
  }
  return smoothed;
}
