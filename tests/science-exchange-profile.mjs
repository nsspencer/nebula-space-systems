import assert from 'node:assert/strict';
import {encodeArrays} from '../public/science-arrays.mjs';

// Diagnostics for the opt-in release benchmark. Never log transfer IDs,
// request parameters, file contents, pairing credentials or user agents.
export function measureExchange(page,enabled){
  let stamp=performance.now(),scripts=0,workers=0;
  if(enabled)page.context().on('request',req=>{
    if(req.method()==='GET'&&new URL(req.url()).pathname.endsWith('.mjs'))scripts++;
  });
  page.on('worker',w=>{if(new URL(w.url()).pathname==='/science-file-worker.mjs')workers++});
  function mark(stage){
    const started=workers;
    if(enabled)console.log(JSON.stringify({stage,ms:Math.round(performance.now()-stamp),scripts,workers}));
    scripts=workers=0;stamp=performance.now();
    return started;
  }
  const observe=async()=>page.evaluate(()=>{
    const frames=[],long=[];
    new PerformanceObserver(list=>{for(const item of list.getEntries())long.push(Math.round(item.duration))}).observe({type:'longtask'});
    let last=performance.now();
    function tick(){const t=performance.now();frames.push(Math.round(t-last));last=t;requestAnimationFrame(tick)}
    requestAnimationFrame(tick);
    window.benchmark=()=>{
      const gl=document.querySelector('#orbit-canvas')?.getContext('webgl2');
      const ext=gl?.getExtension('WEBGL_debug_renderer_info');
      const median=times=>times.sort((a,b)=>a-b)[times.length>>1];
      const result={renderer:ext&&gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),frames:frames.length,
        medianFrameMs:median(frames),maxFrameMs:frames.at(-1),longTasks:long.length,medianLongMs:median(long),maxLongMs:long.at(-1)};
      frames.length=long.length=0;
      return result;
    };
  });
  return {mark,observe,async sample(){
    console.log(JSON.stringify(await page.evaluate(()=>window.benchmark())));
    mark('sampled');
  }};
}

export async function largerImport({editor,click,custom,mark}){
  const count=32768;
  const bytes=await encodeArrays('npy',{version:1,name:'Ramp',kind:'vector',shape:[count],
    columns:[{id:'z',type:'number',unit:'1'}],rows:Array.from({length:count},(_,i)=>[i])},{maxBytes:8388608});
  await custom({mode:'show',tab:'Exchange',datasetId:'sample'});
  await editor.locator('summary').filter({hasText:'Import a scientific file'}).click();
  await editor.getByLabel('Scientific file',{exact:true}).setInputFiles({name:'ramp.npy',
    mimeType:'application/octet-stream',buffer:Buffer.from(bytes)});
  await editor.locator('input[name="New dataset ID"]').fill('ramp');
  mark('NPY selected');
  await click('Preview file');
  await editor.getByRole('button',{name:'Import dataset',exact:true}).waitFor();
  mark('NPY preview');
  await click('Import dataset');
  await editor.getByText(/Imported ramp/).waitFor();
  mark('NPY import');
  const {summary}=await custom({mode:'summary',id:'ramp'});
  assert.equal(summary.columns[0].max,count-1);
}
