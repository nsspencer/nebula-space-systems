import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cloudRaster, coverage, merge, blendPolar } from '../public/cloud-coverage.mjs';
import { polarPosition, projectCap, polarFeed, airPalette } from '../public/polar-clouds.mjs';
import { createCloudTracker } from '../public/weather-tracker.mjs';
import { motionGrid, trackSector } from '../cloud-motion.mjs';

const width=200,size=width*3200;

test('GIBS axes and WGS84 distances agree with EPSG 3413 and 3031',()=>{
  assert.deepEqual(polarPosition(true,90,12),[511.5,511.5]);
  const [x,y]=polarPosition(true,60,-45);
  assert.equal(x,511.5);
  assert.ok(Math.abs((y-511.5)*8192-3323160.27)<0.02);
  const [u,v]=polarPosition(false,-60,0);
  assert.equal(u,511.5);
  assert.ok(Math.abs((v-511.5)*8192+3333134.03)<0.02);
  const grid=new Uint8Array(1024*1024);
  for(let i=0;i<grid.length;i++)grid[i]=i%1024>=512?200:1;
  const north=projectCap(true,grid,360),south=projectCap(false,grid,360);
  assert.equal(north[20*360+150],200);
  assert.equal(south[20*360+150],1);
  assert.equal(north[20*360],north[21*360-1]);
  grid.fill(0);
  assert.equal(projectCap(false,grid,360).some(Boolean),false);
  assert.throws(()=>airPalette('<bad/>'),/color scale/);
});

test('blend conserves clear and missing samples and measures area rather than raster height',()=>{
  const w=360,world=new Uint8Array(w*180).fill(101);
  const north={pixels:new Uint8Array(w*30).fill(201)},south={pixels:new Uint8Array(w*30).fill(1)};
  const stats=blendPolar(world,{north,south},w);
  assert.ok(Math.abs(stats.geo-100*Math.sin(73*Math.PI/180))<1e-8);
  assert.equal(stats.combined,100);
  assert.equal(world[0],201);
  assert.equal(world.at(-1),1);
  assert.ok(world[26*w]>101 && world[26*w]<201);
  assert.equal(world[32*w],101);
  const partial=new Uint8Array(w*180);
  north.pixels[0]=0;
  const empty=blendPolar(partial,{north},w);
  assert.equal(partial[0],0);
  assert.equal(partial.at(-1),0);
  assert.equal(empty.south,0);
  assert.ok(empty.combined>6.69 && empty.combined<6.70);
});

test('polar polling isolates outages, shares work and expires old UTC composites',async()=>{
  const now=Date.UTC(2026,11,22,12);
  let calls=0;
  const poll=polarFeed(async north=>{
    calls++;
    if(!north||calls>1)throw Error('missing');
    return {days:['2026-12-21'],pixels:new Uint8Array([2])};
  },async()=>new Map());
  assert.ok(poll(now).meta.refreshing);
  poll(now);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,2);
  assert.deepEqual(poll(now).meta.north,['2026-12-21']);
  assert.deepEqual(poll(now).meta.south,[]);
  assert.deepEqual(poll(now+86400000).meta.north,[]);
});
function sample(msg,step=0){
  const bytes=new Uint8Array(size*(msg?3:1));
  for(let i=0;i<size;i++){
    const x=i%width-step,y=Math.floor(i/width);
    const v=Math.round(108+48*Math.sin(.13*x+.23*y)+37*Math.cos(.21*x-.07*y));
    bytes[i]=v;
    if(msg){
      bytes[size+i]=(x+y)%3===0?255:(x+y)&31;
      bytes[2*size+i]=i%31===0?0:i%7===0?1:3;
    }
  }
  return bytes;
}
const west={width,west:23,msg:false,id:'GOES-East_ABI',name:'Fixture west'};
const east={width,west:25,msg:true,id:'msg_iodc',name:'Fixture east'};

// Golden digests from the original cloud-mosaic.mjs RGBA algorithm, before
// transfer to the worker. The new MSG input packs red, minimum mask and flags.
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
test('native IR and classified MSG preserve coverage and sector overlap byte for byte',()=>{
  const a=coverage(west,sample(false)),b=coverage(east,sample(true));
  assert.equal(hash(a),'cc88a9b9ede995a41746803d1dfdae64c48e0f712c9694b88b07f662bbc92484');
  assert.equal(hash(b),'b3f0a0295dace4f2d536c88ecbe644bb8f1450bd6247fea96e7e71b6c556b394');
  assert.equal(hash(merge([{...west,data:a},{...east,data:b}])),'15c77fbbbdec88505ca9bc5f1c40027a8fa0c44b3401f6c3f11409cb47d21e62');
  assert.throws(()=>coverage(east,sample(false)),/Incomplete/);
  assert.throws(()=>coverage(west,sample(true)),/Incomplete/);
});

test('mobile and desktop weather rasters are south-first, with north-up earthshine',()=>{
  const data=new Uint8Array(size);
  const top=440; // 58° N, near the start of this test sector
  data.fill(183,top*width,(top+20)*width); // Merge subtracts the no-data offset.
  const scans=[{...west,data}];
  for(const [compact,limit,resolution] of [[false,8192,7200],[true,4096,3600],[true,2048,1800]]){
    const raster=cloudRaster(scans,compact,limit);
    const px=resolution/360;
    assert.equal(raster.width,resolution);
    assert.equal(raster.height,resolution/2);
    const x=west.west+180+5,y=top/20+10;
    assert.equal(raster.thumbnail[(y*360+x)*4],182);
    assert.equal(raster.thumbnail[((179-y)*360+x)*4],0);
    assert.equal(raster.coverage[((179-y)*px)*resolution+x*px],182);
    assert.equal(raster.coverage[(y*px)*resolution+x*px],0);
  }
});

test('cloud imagery crosses 90E continuously and feathers only an unobserved margin',()=>{
  const india={west:80,width:360,data:new Uint8Array(360*3200).fill(201)};
  const japan={west:90,width:360,data:new Uint8Array(360*3200).fill(161)};
  const at=(r,lon)=>r.coverage[140*20*7200+(180+lon)*20];
  const partial=cloudRaster([japan]);
  assert.equal(at(partial,89),0);
  assert.equal(at(partial,90),0);
  assert.ok(at(partial,91)>0 && at(partial,91)<at(partial,92));
  assert.equal(at(partial,93),160);
  const both=cloudRaster([india,japan]);
  assert.deepEqual([89,90,94,98].map(lon=>at(both,lon)),[200,200,180,160]);
  assert.equal(japan.data[0],161);
  india.data.fill(1);
  const clear=cloudRaster([india,japan],true,2048);
  assert.ok(clear.coverage[140*5*1800+271*5]>10);
});

test('worker sends imagery before motion, handles legacy prior coverage and reuses previous scans',async()=>{
  const now=Date.UTC(2026,11,16);
  const older='a'.repeat(24),current='b'.repeat(24),future='c'.repeat(24);
  const previous=coverage(west,sample(false,0));
  const sources=new Map([[older,previous],[current,sample(false,4)],[future,sample(false,6)]]);
  const calls=[];
  const track=createCloudTracker(async id=>{calls.push(id);return sources.get(id);});
  const pair={...west,time:now,from:now-900000,prior:older,priorCoverage:true,current};
  const manifest={pairs:[pair],epoch:now,native:true,revision:'day'};
  const result=await track(manifest,raster=>{assert.equal(raster.width,7200);calls.push('image');});
  assert.deepEqual(calls,[current,'image',older]);
  const exact=motionGrid([trackSector({...pair,data:coverage(west,sources.get(current))},{time:pair.from,data:previous})],now);
  assert.ok(exact);
  assert.deepEqual(result.grid,exact);
  calls.length=0;
  const repeat=await track({...manifest,requestImage:false},()=>assert.fail('Unexpected repeat raster'));
  assert.deepEqual(repeat.grid,exact);
  assert.deepEqual(calls,[]);
  const later=now+900000;
  const changed=await track({...manifest,revision:'updated',epoch:later,
    pairs:[{...pair,current:future,prior:current,priorCoverage:false,time:later,from:now}]});
  assert.deepEqual(calls,[future]);
  assert.equal(changed.motion.epoch,later);
  assert.equal(changed.motion.from[west.name],now);
});

test('a native manifest may contain only a current legacy image or a missing prior',async()=>{
  const time=Date.UTC(2026,11,16);
  const current='e'.repeat(24),prior='d'.repeat(24);
  let uploads=0;
  const track=createCloudTracker(async id=>{
    if(id!==current)throw Error('Missing');
    return coverage(west,sample(false));
  });
  const pair={...west,coverage:true,current,time};
  const meta={epoch:time,revision:'mixed',pairs:[pair],native:true,compact:true};
  const send=raster=>{uploads++;assert.equal(raster.width,3600);};
  const observation=await track(meta,send);
  assert.equal(observation.missing,false);assert.equal(observation.motion,null);
  const partial=await track({...meta,pairs:[{...pair,prior,from:time-900000}]},send);
  assert.equal(partial.missing,true);assert.equal(partial.motion,null);
  await assert.rejects(track({...meta,pairs:[{...pair,current:prior}]},send),/Missing/);
  assert.equal(uploads,2);
});
