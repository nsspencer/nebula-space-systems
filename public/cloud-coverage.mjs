// Native infrared samples are north-first, at 20 pixels per degree. MSG
// carries one extra classification channel and one plane of validity flags.
const PX = 20, LIMIT = 80, HEIGHT = 2 * LIMIT * PX, WIDTH = 360 * PX;
const clamp = x => Math.min(1, Math.max(0, x));

export function coverage(s, input) {
  const size = s.width * HEIGHT;
  if (input.length !== size * (s.msg ? 3 : 1)) throw Error('Incomplete infrared observation');
  const ir = input.subarray(0, size);
  const mask = s.msg ? input.subarray(size, size * 2) : null;
  const valid = s.msg ? input.subarray(size * 2) : null;
  const width = s.width;
  const out = new Uint8Array(width * HEIGHT);

  // Estimate a local warm-surface reference in overlapping cells. Comparing
  // against a single temperature would turn cold clear terrain into clouds.
  const stride = 48;
  const cols = Math.ceil(width / stride), rows = Math.ceil(HEIGHT / stride);
  const warm = new Uint8Array(cols * rows).fill(255);
  for (let y = 0, i = 0; y < HEIGHT; y++) {
    const row = Math.floor(y / stride) * cols;
    for (let x = 0; x < width; x++, i++) {
      if (s.msg ? !(valid[i] & 1) : !ir[i]) continue;
      const v = s.msg ? Math.min(255, 78 + ir[i] * 0.92) : ir[i];
      out[i] = Math.max(1, v);
      const k = row + Math.floor(x / stride);
      if (v > 30 && v < warm[k]) warm[k] = v;
    }
  }
  const ref = new Float32Array(warm.length);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      let total = 0, n = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(rows - 1, y + 1); j++) {
        for (let k = Math.max(0, x - 1); k <= Math.min(cols - 1, x + 1); k++) {
          const v = warm[j * cols + k];
          if (v < 255) { total += v; n++; }
        }
      }
      const latitude = LIMIT - (y + 0.5) * stride / PX;
      ref[i] = Math.min(98 + 0.020 * latitude ** 2, n ? total / n : 255);
    }
  }
  // The MSG cloud mask ends before the IR image reaches the limb. Blend
  // into IR there, so cloud systems continue beyond the mask boundary.
  const east = s.id === 'msg_iodc' ? 45.5 : 0;
  const cosLon = Float32Array.from({ length: width }, (_, x) => Math.cos((s.west + x / PX - east) * Math.PI / 180));
  for (let y = 0, i = 0; y < HEIGHT; y++) {
    const cosLat = Math.cos((LIMIT - y / PX) * Math.PI / 180);
    const v = Math.max(0, y / stride - 0.5);
    const row = Math.floor(v), b = v - row;
    const j = row * cols, k = Math.min(row + 1, rows - 1) * cols;
    for (let x = 0; x < width; x++, i++) {
      if (!out[i]) continue;
      const u = Math.max(0, x / stride - 0.5);
      const l = Math.floor(u), r = Math.min(l + 1, cols - 1), a = u - l;
      const local = ((1 - a) * ref[j + l] + a * ref[j + r]) * (1 - b)
        + ((1 - a) * ref[k + l] + a * ref[k + r]) * b;
      const contrast = Math.max(0, out[i] - local - 6);
      let amount = clamp(contrast / (contrast + 43) * 1.28);
      if (mask && (valid[i] & 2)) {
        // White marks cloud, blue and green mark clear water and land.
        const cloud = mask[i] / 255;
        const classified = cloud * (0.24 + 0.76 * clamp((ir[i] - 30) / 164));
        amount += clamp((cosLat * cosLon[x] - 0.425) / 0.13) * (classified - amount);
      }
      out[i] = 1 + Math.round(254 * amount);
    }
  }
  return out;
}

export function merge(scans) {
  const out = new Uint8Array(WIDTH * WIDTH / 2);
  const offset = (90 - LIMIT) * PX;
  for (const s of scans) {
    const start = (s.west + 180) * PX;
    const blend = 8 * PX;
    for (let y = 0; y < HEIGHT; y++) {
      // Stop at the geostationary limb. At extreme scan angles the
      // footprints diverge and neighboring disks no longer overlap.
      const edge = clamp((Math.min(y, HEIGHT - 1 - y) / PX - 7) / 7);
      const fade = edge * edge * (3 - 2 * edge);
      for (let x = 0, i = (y + offset) * WIDTH + start; x < s.width; x++, i++) {
        const value = s.data[y * s.width + x];
        if (!value) continue;
        const weight = x < blend && start && out[i] ? x / blend : 1;
        out[i] = Math.round(out[i] * (1 - weight) + Math.max(1, (value - 1) * fade) * weight);
      }
    }
  }
  return out;
}

// Both caps are pole-first. Count valid observations (including clear sky)
// by spherical surface area. The original GEO limb is dark by 73 degrees.
export function blendPolar(native,caps,width=WIDTH){
  const height=width/2,rows=width/12;
  let total=0,observed=0,geo=0;
  const stats={};
  for(const key of ['north','south']){
    const cap=caps?.[key]?.pixels;
    const north=key==='north';
    let polar=0,area=0;
    for(let y=0;y<height/2;y++){
      const lat=90-(y+.5)*360/width;
      const weight=Math.cos(lat*Math.PI/180);
      const t=clamp((lat-60)/8),mix=t*t*(3-2*t);
      const edge=clamp((lat-60)/3),fade=edge*edge*(3-2*edge);
      let a=0,b=0,c=0;
      for(let x=0,i=(north?y:height-y-1)*width;x<width;x++,i++){
        const valid=lat<73 && native[i]!==0;
        if(valid)a++;
        const value=cap && y<rows?cap[y*width+x]:0;
        if(value){
          c++;
          // Soften the outer crop if a GEO source is temporarily absent.
          native[i]=valid?Math.round(native[i]*(1-mix)+value*mix):Math.max(1,Math.round(value*fade));
        }else if(!valid)native[i]=0;
        if(valid||value)b++;
      }
      total+=width*weight;geo+=a*weight;observed+=b*weight;
      if(y<rows){area+=width*weight;polar+=c*weight;}
    }
    stats[key]=100*polar/area;
  }
  return {...stats,geo:100*geo/total,combined:100*observed/total};
}

// Planet textures expect south-first red pixels. Earthshine reads a
// north-first 1° average. Avoid an intermediate 100 MB RGBA canvas.
export function cloudRaster(scans, compact = false, textureLimit = 8192, caps) {
  const native = merge(scans);
  // Only fade exposed crop boundaries. A valid clear-sky sample is 1,
  // whereas 0 means no measurement. Never erase a seam's valid neighbor,
  // including the two sides of the antimeridian. Keep tracking data intact.
  const margin=3*PX;
  const ramp=Float32Array.from({length:margin},(_,i)=>{
    const t=i/margin;
    return t*t*(3-2*t);
  });
  for(const s of scans){
    const start=(s.west+180)*PX, end=start+s.width;
    const span=Math.min(margin,s.width>>1);
    for(let y=(90-LIMIT)*PX;y<(90+LIMIT)*PX;y++){
      const row=y*WIDTH, left=row+start, right=row+end-1;
      if(native[left] && !native[row+(start+WIDTH-1)%WIDTH]){
        for(let i=0;i<span;i++)native[left+i]=Math.round(native[left+i]*ramp[i]);
      }
      if(native[right] && !native[row+end%WIDTH]){
        for(let i=0;i<span;i++)native[right-i]=Math.round(native[right-i]*ramp[i]);
      }
    }
  }
  const footprint=blendPolar(native,caps);
  const thumbnail = new Uint8ClampedArray(360 * 180 * 4);
  for (let y = 0; y < 180; y++) {
    for (let x = 0; x < 360; x++) {
      let total = 0;
      for (let j = 0; j < PX; j++) {
        const a = (y * PX + j) * WIDTH + x * PX;
        for (let i = a; i < a + PX; i++) total += native[i];
      }
      const p = 4 * (y * 360 + x);
      thumbnail[p] = thumbnail[p+1] = thumbnail[p+2] = Math.round(total / (PX * PX));
      thumbnail[p+3] = 255;
    }
  }
  // WebGL 2 guarantees a 2048 texture side. Use exact area averages and
  // preserve the full input resolution for independent motion estimation.
  const step = textureLimit < 3600 ? 4 : compact || textureLimit < WIDTH ? 2 : 1;
  const width = WIDTH / step, height = width / 2;
  if (textureLimit < width) throw Error('Insufficient texture size');
  const pixels = step === 1 ? native : new Uint8Array(width * height);
  if (step === 1) {
    const row = new Uint8Array(width);
    for (let y = 0; y < height / 2; y++) {
      const i = y * width, j = (height - 1 - y) * width;
      row.set(native.subarray(i, i + width));
      native.copyWithin(i, j, j + width);
      native.set(row, j);
    }
  } else {
    for (let y = 0; y < height; y++) {
      let p = (height - 1 - y) * width;
      for (let x = 0; x < width; x++) {
        let total = 0;
        for (let j = 0; j < step; j++) {
          const a = (y * step + j) * WIDTH + x * step;
          for (let k = a; k < a + step; k++) total += native[k];
        }
        pixels[p++] = Math.round(total / (step * step));
      }
    }
  }
  return { width, height, coverage:pixels, thumbnail, footprint };
}
