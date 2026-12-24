// This module runs in the viewer and as a dedicated image worker. Keep
// Three.js and the WebGL context on the rendering thread.
function canvas2d(width, height) {
  const canvas = typeof document === 'undefined' ? new OffscreenCanvas(width, height) : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { willReadFrequently: true });
}

export function overview(image, southFirst = false) {
  const ctx = canvas2d(360, 180);
  ctx.imageSmoothingQuality = 'high';
  if (southFirst) ctx.setTransform(1, 0, 0, -1, 0, 180);
  ctx.drawImage(image, 0, 0, 360, 180);
  return ctx.getImageData(0, 0, 360, 180).data;
}

// The geographic texture is south-first. Earthshine uses an ordinary
// north-up thumbnail. Read strips to bound the temporary RGBA storage.
export function redPixels(image, limit) {
  const width = Math.min(image.width, limit);
  const height = Math.round(image.height * width / image.width);
  const scale = image.height / height;
  const strip = 96;
  const context = canvas2d(width, strip);
  const coverage = new Uint8Array(width * height);
  for (let top = 0; top < height; top += strip) {
    const rows = Math.min(strip, height - top);
    context.drawImage(image, 0, top * scale, image.width, rows * scale, 0, 0, width, rows);
    const pixels = context.getImageData(0, 0, width, rows).data;
    for (let row = 0; row < rows; row++) {
      const from = row * width * 4;
      const to = (height - top - row - 1) * width;
      for (let x = 0; x < width; x++) coverage[to + x] = pixels[from + x * 4];
    }
  }
  return { coverage, width, height };
}

function prepare(image, limit) {
  return { ...redPixels(image, limit), thumbnail: overview(image) };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope && self.location.href===import.meta.url) {
  self.onmessage = async ({ data: { blob, limit, terrain, resizeWidth } }) => {
    let bitmap;
    try {
      // Three.js cannot flip an ImageBitmap at upload. Orient it here
      // once, then transfer the bitmap itself without copying its pixels.
      const resize=resizeWidth?{resizeWidth,resizeQuality:'high'}:{};
      if (terrain) {
        bitmap = await createImageBitmap(blob, { ...resize, imageOrientation: 'flipY', premultiplyAlpha: 'none' });
        if (bitmap.width > limit) return self.postMessage(null);
        const thumbnail = overview(bitmap, true);
        self.postMessage({ image: bitmap, thumbnail, southFirst: true }, [bitmap, thumbnail.buffer]);
        bitmap = null;
        return;
      }
      bitmap = await createImageBitmap(blob,resize);
      const result = prepare(bitmap, limit);
      self.postMessage(result, [result.coverage.buffer, result.thumbnail.buffer]);
    } catch {
      self.postMessage(null);
    } finally {
      bitmap?.close();
    }
  };
}

// Revisions are minutes apart. Release the worker (including the decoded
// image and canvas backing stores) between revisions and reuse the same
// downloaded bytes if a browser needs the main-thread decoder.
async function decodeOffThread(blob, limit, terrain, resizeWidth) {
  const worker = new Worker(new URL('./orbit-raster.mjs', import.meta.url), { type: 'module' });
  let timeout;
  try {
    return await new Promise((resolve, reject) => {
      timeout = setTimeout(() => resolve(null), 15000);
      worker.onmessage = event => resolve(event.data);
      worker.onerror = event => { event.preventDefault(); reject(event.error); };
      worker.onmessageerror = () => resolve(null);
      worker.postMessage({ blob, limit, terrain, resizeWidth });
    });
  } finally {
    clearTimeout(timeout);
    worker.terminate();
  }
}

export async function loadRaster(url, limit, terrain = false, resizeWidth) {
  const response = await fetch(url,{priority:terrain?'high':'auto'});
  if (!response.ok) throw new Error('Earth imagery unavailable');
  const blob = await response.blob();
  if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function') {
    const prepared = await decodeOffThread(blob, limit, terrain, resizeWidth).catch(() => null);
    if (prepared) return prepared;
  }
  const image = new Image();
  const src = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = src;
    });
    if(resizeWidth && image.width>resizeWidth){
      const ctx=canvas2d(resizeWidth,Math.round(image.height*resizeWidth/image.width));
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(image,0,0,ctx.canvas.width,ctx.canvas.height);
      return terrain ? {image:ctx.canvas,thumbnail:overview(ctx.canvas),southFirst:false} : prepare(ctx.canvas,limit);
    }
    return terrain ? { image, thumbnail: overview(image), southFirst: false } : prepare(image, limit);
  } finally {
    URL.revokeObjectURL(src);
  }
}

// Compact Studio sessions already have a decoded day raster in the globe.
// Consumers borrow that image. Only dispose their own canvas / GL resources.
let compactDay;
const referenceDayURL='/orbit-assets/earth-day-mobile.jpg';
export function compactDayRaster(){
  return compactDay??=loadRaster(referenceDayURL,2048,true,2048).catch(error=>{
    compactDay=undefined;throw error;
  });
}
export async function chartDayRaster(){
  if(compactDay)return compactDay;
  const image=new Image();
  image.src=referenceDayURL;
  await image.decode();
  return {image,southFirst:false};
}
export function drawDayRaster(ctx,{image,southFirst},x,y,width,height){
  if(!southFirst){ctx.drawImage(image,x,y,width,height);return;}
  ctx.save();
  try{
    ctx.translate(x,y+height);
    ctx.scale(1,-1);
    ctx.drawImage(image,0,0,width,height);
  }finally{ctx.restore();}
}
