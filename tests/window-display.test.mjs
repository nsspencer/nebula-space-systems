import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as sat from 'satellite.js';
import {trackSegments} from '../public/world-map.mjs';
import {displaySettings,fitDocks,fitReadouts,labelLayout,formatDisplay,trendReader,trendSampler,trendSchedule,panelSettings} from '../public/workspace-view.mjs';
import {createOrbitTrace} from '../public/orbit-objects.mjs';
import {satelliteRecord} from '../public/astro.mjs';

test('Attached readouts retain separate marker offsets and parked positions',()=>{
  const defaults=panelSettings({object:'sat:a'});
  assert.equal(defaults.offscreen,'hide');assert.equal(defaults.followHidden,false);
  const p=panelSettings({object:'sat:a',x:-32,y:9,offscreen:'park',parkX:100,parkY:0,followHidden:true,leaderTip:'ring',tipDiameter:7});
  assert.deepEqual(panelSettings(JSON.parse(JSON.stringify(p))),p);
  for(const patch of [{parkX:-1},{parkY:101},{parkX:NaN},{offscreen:'keep'},{followHidden:1},{leaderTip:'???'},{tipDiameter:0}])
    assert.throws(()=>panelSettings({...p,...patch}));
  for(const attachment of ['In view','Out of view',undefined])
    assert.equal(formatDisplay({text:'{attachment}'},{time:0,attachment}),attachment??'—');
});
test('Plotting a native RF margin preserves signed dB and rejects linear reinterpretation',()=>{
  const panel=panelSettings({kind:'trend',source:'value:margin',unit:'dB',sampling:'scenario'});
  const lookup=(id,key)=>key==='unit'?'dB':-7.3;
  const reader=trendReader(panel,{},lookup);
  assert.equal(reader.read(0),-7.3);assert.equal(reader.unit,'dB');
  assert.throws(()=>trendReader({...panel,unit:'W'},{},lookup));
});
test('Annotation leaders block crossing captions while leaving nearby label slots available',()=>{
  const position=(x,y,avoidLabels=true)=>{
    const l=labelLayout(320,220,{avoidLabels});
    l.connector({from:{x:20,y:10},to:{x:220,y:210}});
    return l.place(x,y,2,54,14);
  };
  assert.notEqual(position(80,90).index,0);
  assert.equal(position(80,46).index,0);
  assert.equal(position(80,90,false).left,87);
});

test('Floating cards reserve fixed placements and projected points, then connect to the nearest edge',()=>{
  const area={left:20,top:-40,right:300,bottom:100};
  const item={x:110,y:8,width:90,height:48,anchor:{x:110,y:8}};
  const fixed={x:110,y:-40,width:80,height:140,avoid:false};
  const [a,b]=fitReadouts([item,fixed],area,[],5);
  assert.deepEqual([b.x,b.y],[110,-40]);
  assert.deepEqual([a.x,a.y],[195,8]);
  assert.deepEqual(a.leader,{from:item.anchor,to:{x:195,y:8}});
  const [c]=fitReadouts([item],area,[],5);
  assert.ok(Math.hypot(c.leader.to.x-110,c.leader.to.y-8)>=10);
  assert.deepEqual([item.x,item.y],[110,8]);
  const [small]=fitReadouts([{...item,width:400}],area,[{x:20,y:-40,width:280,height:110}],6,true);
  assert.ok(small.scale>0&&small.scale<1&&small.y>=70&&small.x+small.width<=300.001&&small.y+small.height<=100.001);
});
test('Crowded cards preserve priority, fixed reservations, tie order and minimum readable scale',()=>{
  const area={left:0,top:0,right:200,bottom:70};
  const base={width:120,height:70,x:0,y:0,crowding:'hide'};
  const cards=[{...base,priority:-1},{...base,priority:10},{...base,priority:10}];
  for(const exporting of [false,true]){
    const [low,high,tied]=fitReadouts(cards,area,[],0,exporting);
    assert.ok(low.hidden&&tied.hidden);assert.equal(high.scale,1);
    const [forced,fixed]=fitReadouts([cards[1],{...cards[0],avoid:false}],area,[],0,exporting);
    assert.ok(forced.hidden);assert.equal(fixed.x,0);
    const [first,fallback]=fitReadouts([cards[1],{...cards[0],crowding:'overlap'}],area,[],0,exporting);
    assert.ok(first.z>fallback.z);
    const shrink={...cards[0],crowding:'shrink',minScale:65};
    const [scaled]=fitReadouts([shrink,cards[1]],area,[],0,exporting);
    assert.ok(scaled.scale>=.65&&Math.abs(scaled.scale-2/3)<1e-4);
    assert.equal(scaled.x,120);assert.ok(scaled.x+scaled.width<=200.00001);
    assert.ok(fitReadouts([{...shrink,minScale:67},cards[1]],area,[],0,exporting)[0].hidden);
    assert.ok(fitReadouts([{...base,width:201}],area,[],0,exporting)[0].hidden);
    assert.ok(fitReadouts(cards,{...area,right:360},[],0,exporting).every(r=>r.scale===1));
  }
  assert.equal(cards[0].x,0);
  const p=panelSettings({priority:-1,priorityBoost:5,crowding:'shrink',minScale:55,
    leaderWidth:2.5,leaderInk:'custom',leaderOpacity:33,leaderPattern:'dotted',leaderColor:'#aabbcc'});
  assert.deepEqual(panelSettings(JSON.parse(JSON.stringify(p))),p);
  assert.equal(panelSettings({kind:'trend',plotHeight:24}).plotHeight,24);
  for(const bad of [{kind:'trend',plotHeight:23},{kind:'gauge',plotHeight:-1},
    {priority:Infinity},{priorityBoost:'1'},{minScale:0},{minScale:101},{crowding:'bogus'},
    {leaderWidth:0},{leaderInk:'bad'},{leaderPattern:'bad'},{leaderColor:'#abc'},{leaderOpacity:-1},{leaderOpacity:101}])
    assert.throws(()=>panelSettings(bad));
});
test('Nearest free readout position agrees with exhaustive integer grid searches in crowded frames',()=>{
  let seed=2105,checked=0;
  const next=n=>Math.floor((seed=seed*16807%2147483647)/2147483647*n);
  for(let trial=0;trial<200;trial++){
    const x=next(29),y=next(21),gap=next(4);
    const obstacles=Array.from({length:next(8)},()=>({x:next(38)-5,y:next(26)-4,width:next(10)+1,height:next(8)+1}));
    const [a]=fitReadouts([{x,y,width:6,height:4}],{left:0,top:0,right:34,bottom:24},obstacles,gap);
    const blocked=(i,j)=>obstacles.some(r=>i+6+gap>r.x&&i<r.x+r.width+gap&&j+4+gap>r.y&&j<r.y+r.height+gap);
    let closest=Infinity;
    for(let i=0;i<=28;i++)for(let j=0;j<=20;j++)if(!blocked(i,j))closest=Math.min(closest,(i-x)**2+(j-y)**2);
    if(!Number.isFinite(closest))continue;
    checked++;
    assert.equal(blocked(a.x,a.y),false);
    assert.equal((a.x-x)**2+(a.y-y)**2,closest);
  }
  assert.ok(checked>190);
});

test('Docked graphics preserve anchors, slide inward in a crop, and keep viewer positions when there is room',()=>{
  const cards=['top-right','top-left'].map(anchor=>({anchor,width:210,height:80}));
  const positions=box=>fitDocks(cards,box,9).map(p=>[p.item.anchor,p.x,p.y,p.scale]);
  assert.deepEqual(positions({left:12,top:-8,right:550,bottom:300}),[['top-left',12,-8,1],['top-right',340,-8,1]]);
  assert.deepEqual(positions({left:12,top:-8,right:312,bottom:300}),[['top-left',12,-8,1],['top-right',102,220,1]]);
  assert.equal(fitDocks(cards,{left:12,top:-8,right:312,bottom:300},9,false)[1].y,81);
  cards[0].x=290;cards[0].y=130;
  assert.deepEqual(positions({right:550,bottom:300}),[['top-left',0,0,1],['top-right',290,130,1]]);
  assert.equal(displaySettings({}).avoidPanels,true);
  assert.equal(displaySettings({avoidPanels:false,panelGap:0}).avoidPanels,false);
  assert.throws(()=>displaySettings({avoidPanels:1}));
  assert.throws(()=>displaySettings({panelGap:-1}));
});
test('Crowded layouts fit all six docks inside output at one scale with no overlaps or order dependence',()=>{
  const cards=['top-left','top-center','top-right','bottom-left','bottom-center','bottom-right']
    .map((anchor,i)=>({anchor,width:164+i*14,height:110+i*3}));
  for(const right of [25,142,350,550,860])for(const bottom of [50,180,500,1200]){
    const frame={right,bottom,left:-6,top:7};
    const result=fitDocks(cards,frame,8);
    assert.deepEqual(result,fitDocks(cards.slice().reverse(),frame,8));
    assert.equal(result.length,6);
    for(const [i,p] of result.entries()){
      assert.ok(p.scale>0&&p.scale<=1&&p.scale===result[0].scale);
      assert.ok(p.x>=-6.001&&p.y>=6.999&&p.x+p.width<=right+.001&&p.y+p.height<=bottom+.001);
      const gap=p.scale*8-.001;
      for(const q of result.slice(i+1))assert.ok(p.x+p.width+gap<=q.x||q.x+q.width+gap<=p.x||p.y+p.height+gap<=q.y||q.y+q.height+gap<=p.y);
    }
  }
});

test('Readouts format numeric data, booleans and vectors, preserve literals and tolerate missing sources',()=>{
  const [block]=displaySettings({blocks:[{text:'{clock} · {altitude|1} · {value:x} {unit:x}\n{value:ok} {value:no} {name} <b> {constructor}'}]}).blocks;
  const context={time:60000,focus:{altitude:601.052},record:['1','Test']};
  const field=(id,key,t)=>{
    if(t!==60000)throw Error();
    if(id==='ok')return false;
    if(id==='x')return key==='unit'?'m':[3,1,.04];
    throw Error();
  };
  assert.equal(formatDisplay(block,context,field),'00:01:00 · 601.1 · 3.00  1.00  0.04 m\nFalse — Test <b> —');
});
test('Ground path limits use nonuniform timestamps, unwrapped longitude and the actual clipped interval',()=>{
  const points=[{x:.99,y:0},{x:1,y:.1},{x:1.04,y:.3}];
  for(const dir of [-1,1]){
    const times=[0,5000*dir,25000*dir],mid=[];
    const pieces=trackSegments(points,times,.25,t=>{mid.push(t);return true;});
    assert.deepEqual(mid,[2500*dir,10000*dir]);
    assert.deepEqual(pieces[0].at(-1),{x:1.02,y:.2});
    assert.deepEqual(trackSegments(points,times,0),[]);
    assert.deepEqual(trackSegments(points,times,null),[points]);
  }
});

test('A slow panel draw does not consume the next plot’s sample time',()=>{
  let clock=0;
  const ctx={time:125,project:{start:0,end:3000}},schedule=trendSchedule(()=>clock,2);
  const values=[];
  const tasks=['a','b'].map(id=>{
    const p=panelSettings({kind:'trend',sampling:'scenario',source:'value:'+id,sampleSeconds:1});
    const reader=trendReader(p,ctx,(_,key,t)=>key==='unit'?'s':t/1000);
    return {p,reader,pixels:80,paint(samples,current){clock+=5;values.push(current);}};
  });
  assert.equal(schedule(ctx,tasks),false);
  ctx.time=656;
  assert.equal(schedule(ctx,tasks),false);
  assert.deepEqual(values,[.125,.125,.656,.656]);
});
test('Expensive fractional playhead requests cannot starve the scenario curve during playback',()=>{
  const ctx={time:125,project:{start:0,end:3000}};
  const calls=[];
  const schedule=trendSchedule(()=>calls.length*5,2);
  const p=panelSettings({kind:'trend',sampling:'scenario',source:'value:clock',sampleSeconds:1});
  const reader=trendReader(p,ctx,(id,key,t)=>{
    if(key==='unit')return 's';
    calls.push(t);return t/1000;
  });
  let result;
  const plots=[{p,reader,pixels:250,paint(samples,current){result=[samples.done,current];}}];
  for(let i=0;i<9;i++){
    ctx.time=125+i*200;
    const pending=schedule(ctx,plots);
    assert.equal(calls.length,i+1);
    assert.equal(pending,i<8);
  }
  assert.deepEqual(calls.filter(t=>t%1000===0).sort((a,b)=>a-b),[0,1000,2000,3000]);
  assert.deepEqual(result,[4,1.725]);
  assert.equal(schedule(ctx,plots),false);
  assert.equal(calls.length,9);
});
test('3D duration and style are shader uniforms, switching frame keeps cached propagation',()=>{
  const epoch=Date.UTC(2026,0,1);
  const record=satelliteRecord(['123','Test',epoch,15,.001,65,45,0,25,0,0,0],sat);
  const scene=new THREE.Scene();
  let calls=0;
  const trace=createOrbitTrace(scene,{...sat,sgp4(...args){calls++;return sat.sgp4(...args);}});
  const render=(inertial,settings)=>trace.update(record,epoch,{inertial,sidereal:1,display:displaySettings(settings)},0,1200,800,true);
  render(false,{pastMinutes:10,futureMinutes:0,pathOpacity:40,pathWidth:2});
  const first=calls,uniforms=scene.children[1].material.uniforms;
  assert.ok(Math.abs(uniforms.past.value-10*record.no/(2*Math.PI))<1e-9);
  assert.equal(uniforms.future.value,0);assert.equal(uniforms.opacity.value,.4);assert.equal(uniforms.stroke.value,2);
  render(true,{pastMinutes:0,futureMinutes:null});
  assert.equal(scene.children[0].material.uniforms.future.value,.5);
  assert.equal(scene.children[0].material.uniforms.past.value,0);
  assert.equal(calls,first);assert.ok(first>0);
});

test('Scenario plot samples are independent of frame order and reuse the overlapping time grid',()=>{
  const options=panelSettings({kind:'trend',sampling:'window',seconds:6,ahead:50,sampleSeconds:1,source:'value:flight',unit:'ms'});
  const ctx={time:4000,project:{start:0,end:11500},record:['001']};
  let calls=0;
  const reader=trendReader(options,ctx,(_,key,t)=>{
    if(key==='unit')return 's';
    calls++;
    if(t===2000)throw Error('Outage');
    return t/1000;
  });
  const series=trendSampler(),data=row=>{const list=[];row.each((t,y)=>list.push([t,Number.isFinite(y)?y:null]));return list;};
  let allowed=2;
  const paused=series(options,ctx,250,reader.read,()=>allowed-->0);
  assert.equal(paused.pending,true);assert.equal(paused.done,2);
  const complete=series(options,ctx,250,reader.read);
  assert.equal(complete.pending,false);assert.equal(complete.step,1000);assert.equal(calls,7);
  const original=data(complete);
  assert.deepEqual(original,[[1000,1000],[2000,null],[3000,3000],[4000,4000],[5000,5000],[6000,6000],[7000,7000]]);
  ctx.time=5000;series(options,ctx,250,reader.read);assert.equal(calls,8);
  ctx.time=11000;
  const tail=series(options,ctx,250,reader.read);
  assert.deepEqual(data(tail).map(r=>r[0]),[8000,9000,10000,11000,11500]);
  ctx.time=4000;
  assert.deepEqual(data(series(options,ctx,250,reader.read)),original);
  const all={...options,sampling:'scenario',sampleSeconds:0};
  const wide=series(all,ctx,4,reader.read);
  assert.equal(wide.count,5);assert.equal(wide.min,0);assert.equal(wide.max,11500);
  const seen=calls;ctx.time=7000;
  series(all,ctx,4,reader.read);assert.equal(calls,seen);
  ctx.project={...ctx.project};series(all,ctx,4,reader.read);assert.equal(calls,seen+5);
});
test('Selected plots invalidate on observation changes and scale with pixels, including long missions',()=>{
  const p=panelSettings({kind:'trend',sampling:'scenario',source:'speed',unit:'m/s'});
  const sample=trendSampler();
  const ctx={time:3000,project:{start:0,end:315360000000},record:['A'],observerId:'point:west'};
  let called=0;
  ctx.sampleSelected=(key,t)=>{called++;return ctx.record[0]==='A'?7.5:6;};
  const reader=trendReader(p,ctx);
  assert.equal(sample(p,ctx,180,reader.read).max,7500);
  assert.equal(called,181);
  ctx.record=['B'];assert.equal(sample(p,ctx,180,reader.read).max,6000);
  assert.equal(called,362);
  ctx.observerId='point:east';sample(p,ctx,180,reader.read);
  assert.equal(called,543);
  const tiny=sample({...p,sampling:'window',seconds:.001,ahead:100},ctx,180,reader.read);
  assert.equal(tiny.step,1);assert.equal(tiny.count,2);
  assert.throws(()=>panelSettings({...p,unit:'deg'}));
  assert.throws(()=>panelSettings({...p,ahead:101}));
  assert.throws(()=>panelSettings({...p,sampleSeconds:-.5}));
  assert.equal(panelSettings({kind:'trend'}).sampling,'playback');
});

test('Three expensive providers take turns, share native samples across units and stop work when hidden',()=>{
  const ctx={time:1500,project:{start:0,end:3000}};
  const calls=[],painted=new Map();
  let clock=0;
  const schedule=trendSchedule(()=>clock,2);
  const query=(id,k,t)=>{
    if(k==='unit')return 'km';
    calls.push([id,t]);clock+=3;
    return t===2000?null:t/1000;
  };
  const panels=['alpha','bravo','charlie'].flatMap(id=>['km','m'].map(unit=>{
    const p=panelSettings({kind:'trend',sampling:'scenario',source:'value:'+id,unit,sampleSeconds:1});
    return {p,pixels:100,reader:trendReader(p,ctx,query),paint(samples,current){
      const all=[];
      samples.each((t,v)=>all.push(Number.isFinite(v)?v:null));
      painted.set(id+unit,[current,all]);
    }};
  }));
  let pending;
  for(let i=0;i<15;i++){
    pending=schedule(ctx,panels);
    assert.equal(calls.length,i+1);
    assert.equal(calls[i][0],['alpha','bravo','charlie'][i%3]);
    assert.equal(pending,i<14);
  }
  assert.deepEqual(painted.get('alphakm'),[1.5,[0,1,null,3]]);
  assert.deepEqual(painted.get('alpham'),[1500,[0,1000,null,3000]]);
  ctx.time=3000;
  assert.equal(schedule(ctx,panels),false);
  assert.equal(calls.length,15);
  ctx.time=1500;
  assert.equal(schedule(ctx,panels),false);
  assert.equal(calls.length,15);
  assert.equal(schedule(ctx,[]),false);
  assert.equal(schedule(ctx,panels),true);
  assert.equal(calls.length,16);
});
test('A moving plot does not starve peer charts under seeks, and units change without resampling',()=>{
  const ctx={time:2000,project:{start:0,end:100000}};
  const ids=['a','b','c','d'],cost=[];
  const schedule=trendSchedule(()=>cost.length*4,2);
  function task(id,unit){
    const p=panelSettings({kind:'trend',sampling:'window',seconds:8,source:'value:'+id,unit,sampleSeconds:1});
    const reader=trendReader(p,ctx,(key,type,t)=>{
      if(type==='unit')return 's';
      cost.push([id,t]);return t/1000;
    });
    return {p,reader,pixels:300,paint(){}};
  }
  for(let i=0;i<20;i++){
    ctx.time=1000*(i+1);
    assert.equal(schedule(ctx,ids.map(id=>task(id,i%2?'ms':'s'))),true);
    assert.equal(cost.length,i+1);
    assert.deepEqual(cost[i],[ids[i%4],ctx.time]);
  }
});

test('Center reservation protects the same fraction of narrow, wide and inset panel layouts',()=>{
  assert.equal(displaySettings({}).panelCenterReserve,0);
  for(const reserve of [-1,100,Infinity,NaN])assert.throws(()=>displaySettings({panelCenterReserve:reserve}));
  const cards=['top-left','bottom-right','top-center','top-right','bottom-left','bottom-center']
    .map((anchor,i)=>({anchor,width:124+37*i,height:71+12*i}));
  for(const width of [166,300,1024])for(const height of [132,248,660])
    for(const count of [1,3,6])for(const reserve of [10,25,55])for(const preference of [true,false]){
      const left=-30,top=18,box={left,top,right:left+width,bottom:top+height};
      const result=fitDocks(cards.slice(0,count),box,6,preference,reserve);
      assert.equal(result.length,count);
      for(const [i,r] of result.entries()){
        assert.ok(r.scale>0&&r.scale<=1);
        const gap=6*r.scale-.001;
        const clear=q=>r.x+r.width+gap<=q.x||q.x+q.width+gap<=r.x||r.y+r.height+gap<=q.y||q.y+q.height+gap<=r.y;
        assert.ok(clear({x:left+width*(100-reserve)/200,y:top+height*(100-reserve)/200,width:width*reserve/100,height:height*reserve/100}));
        assert.ok(result.slice(i+1).every(clear));
      }
    }
});

test('adjacent offset path captions connect back to their own dots only with clear sight and sufficient reach',()=>{
  function layout(labelReach,blocked=false){
    const l=labelLayout(350,190,{labelReach,labelGap:7});
    if(blocked)l.reserve(154,92,5,4,0);
    return l.place(150,100,4,77,15,2,'nearby');
  }
  const clear=layout(90);
  assert.equal(clear.index,2);
  assert.ok(clear.leader.dx>0&&clear.leader.dy<0);
  assert.ok(Math.abs(Math.hypot(clear.leader.x,clear.leader.y)-5)<1e-8);
  for(const hit of [layout(0),layout(8),layout(90,true)])assert.equal(hit.leader,undefined);
});

test('Plot CSV separates cursor and sample times, preserves gaps, and quotes user-entered labels',async()=>{
  const {plotCSV}=await import('../public/figures.mjs');
  const series=[{name:'=1,2',source:'altitude',subject:'@selected',unit:'km',value:4,data:[[0,5],[2000,null]]}];
  const report={time:123,blocks:[{visible:true,index:1,series}]};
  const csv=plotCSV(report,1);
  assert.match(csv,/"'=1,2"/);
  assert.match(csv,/cursor,1970-01-01T00:00:00.123Z,123,4/);
  assert.match(csv,/sample,1970-01-01T00:00:02.000Z,2000,\r\n/);
  assert.throws(()=>plotCSV(report,0));
  series[0].pending=true;
  assert.throws(()=>plotCSV(report,1));
});

test('Live controls displace only obstructed docks without covering reserved space',()=>{
  const left={anchor:'bottom-left',width:270,height:212};
  const right={anchor:'top-right',width:210,height:40};
  const frame={right:948,bottom:468};
  const hud=[{x:-10,y:77,width:78,height:330},{x:-10,y:408,width:575,height:130}];
  const [r,l]=fitDocks([left,right],frame,6,true,15,hud);
  assert.equal(l.item,left);assert.equal(r.item,right);
  assert.deepEqual([r.x,r.y,r.scale],[738,0,1]);
  assert.deepEqual([l.x,l.y,l.scale],[74,190,1]);
  const [small]=fitDocks([left],{right:300,bottom:260},6,true,0,[{x:-5,y:0,width:60,height:260}]);
  assert.ok(small.scale<1&&small.scale>=.75&&small.x>=61&&small.x+small.width<=300);
  const blocked=[{x:0,y:0,width:948,height:468}];
  assert.deepEqual(fitDocks([left],frame,6,true,15,blocked),fitDocks([left],frame,6,true,15));
});
