// Build once from NOAA NCEI ETOPO 2022, 60 arc-second ice-surface GeoTIFF.
// https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/60s/60s_surface_elev_gtif/ETOPO_2022_v1_60s_N90W180_surface.tif
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = new URL('./public/orbit-assets/relief/', import.meta.url);
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));

// Pixel centers, north first. Padding is sampled from neighboring cells,
// including across the antimeridian. Ocean depths and depressions are clamped
// to sea level to preserve the water surface. Elevation units are 32 metres.
export function packRelief(z, width, height, left, top, w, h) {
  const out = Buffer.alloc(w * h * 4);
  const dy = 40007860 / width;
  const at = (x,y) => z[clamp(y,0,height-1)*width + (x + width) % width];
  let peak = 0;
  for (let j = 0, i = 0; j < h; j++) {
    const y = top + j;
    const dx = dy * Math.max(0.08, Math.sin(Math.PI * (clamp(y, 0, height-1) + 0.5) / height));
    for (let k = 0; k < w; k++, i+=4) {
      const x = left + k;
      const center = at(x,y);
      const east = at(x+1,y) - at(x-1,y);
      const north = at(x,y-1) - at(x,y+1);
      // Encode signed geographic gradients around exact zero at byte 128.
      out[i] = clamp(Math.round(128 + 128 * east/dx), 1, 255);
      out[i+1] = clamp(Math.round(128 + 128 * north/dy), 1, 255);
      out[i+2] = Math.min(255, Math.round(center/32));
      peak = Math.max(peak, out[i+2]);
      const valley = (at(x-2,y) + at(x+2,y) - 2*center) / dx
                   + (at(x,y-2) + at(x,y+2) - 2*center) / dy;
      out[i+3] = clamp(Math.round(valley * 96), 0, 255);
    }
  }
  return { data: out, peak };
}

async function build(path) {
  const image = sharp(path, { limitInputPixels: false });
  const {width, height, depth} = await image.metadata();
  if (width !== 21600 || height !== 10800 || depth !== 'float') throw Error('Expected ETOPO 2022 60s surface raster');
  await mkdir(root, {recursive:true});
  const heights = new Uint16Array(width * height);
  const base = new Uint16Array(2160 * 1080);
  // Decode in strips to limit peak memory and retain signed float elevations.
  for (let y=0; y<height; y+=600) {
    const bytes = await sharp(path, {limitInputPixels:false}).extract({left:0,top:y,width,height:600})
      .toColourspace('b-w').raw({depth:'float'}).toBuffer();
    const values = new Float32Array(bytes.buffer, bytes.byteOffset, width*600);
    for (let i=0, j=y*width; i<values.length; i++,j++) heights[j] = clamp(Math.round(values[i]),0,8160);
  }
  const sample = (lon,lat) => heights[Math.floor((90-lat)*60)*width+Math.floor((lon+180)*60)];
  if (sample(86.925,27.99)<6000 || sample(-150,0)!==0 || sample(40,-80)<1400) {
    throw Error('Unexpected elevation units or geographic registration');
  }
  for(let y=0;y<1080;y++) for(let x=0;x<2160;x++){
    let total=0;
    for(let j=0;j<10;j++){
      const p=(y*10+j)*width+x*10;
      for(let k=0;k<10;k++) total+=heights[p+k];
    }
    base[y*2160+x]=Math.round(total/100);
  }
  let size = 0;
  async function save(name, pixels) {
    const data = gzipSync(pixels,{level:4});
    await writeFile(new URL(name+'.bin.gz', root), data);
    size += data.length;
  }
  const peaks = [];
  for(let y=0;y<18;y++){
    for(let x=0;x<36;x++){
      const { data, peak } = packRelief(heights,width,height,x*600-12,y*600-12,624,624);
      if(peak) await save(y+'-'+x,data);
      peaks.push(peak);
    }
    console.log('Terrain rows',y+1,'of 18');
  }
  // The header lets clients skip requests for empty ocean cells.
  await save('overview',Buffer.concat([Buffer.from(peaks),packRelief(base,2160,1080,0,0,2160,1080).data]));
  console.log({size,tiles:peaks.filter(Boolean).length,everest:sample(86.925,27.99)});
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await build(process.argv[2] ?? '.orbital-cache/etopo-2022-60s.tif');
}
