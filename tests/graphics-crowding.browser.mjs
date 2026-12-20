import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {importScenario,exportScenario} from '../public/scenarios.mjs';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage} from './live-navigation-fixture.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/crowded-readouts';
await mkdir(dir,{recursive:true});
const group=process.env.ORBITAL_EXPORT_GROUP??'priority';
const p=importScenario(await readFile(new URL('../output/Graphics-manager/verification/Carrier-selection.json',import.meta.url),'utf8'));
const map=p.workspace.views.find(v=>v.id==='surface');
p.name='Handover readouts';
if(group==='briefing'){
  p.name='Arc • Eastern downlink';
  p.lab.nodes.push({id:'backup-slot',op:'not',name:'Outside carrier reservation',type:'interval',refs:{source:'reservation'},params:{}});
  const swatch=['#7192a5','#5cf6d3','#ffbd68'];
  map.name='Downlink';
  map.camera.map.zoom=11;
  map.display.geometry[0]={...map.display.geometry[0],width:4,routeColors:swatch,label:false};
  map.display.blocks=[
    {text:'ARC   /   EAST    ·    {clock} UTC',size:18,ink:'#e1f3ff',anchor:'top-left',background:82},
    ...[2,3].map(route=>({
      text:'ROUTE 0'+route+'   /   LINK MARGIN',when:route===2?'reservation':'backup-slot',
      background:86,ink:swatch[route-1],size:18,precision:1,
      panel:{kind:'trend',sampling:'scenario',source:'value:downlink-path'+route+'-margin',unit:'dB',low:20,high:35,autoRange:false,
        free:true,width:294,plotHeight:104,object:'point:east',x:10,y:-43,leaderInk:'text',
        leaderOpacity:90,leaderWidth:2.2,leaderPattern:'dashed',accent:'#ffffff',priority:10,crowding:'shrink',minScale:64}
    }))
  ];
  map.display.capturePresets=[{name:'Downlink review',settings:{format:'webm',width:640,height:384,fit:'crop',
    panelPlacement:'frame',floatingPlacement:'frame',panelMargin:4,annotations:true,shots:[],step:5,duration:175,fps:6,offset:0}}];
  const portable=exportScenario(p,{includePrivate:true});
  assert.equal(importScenario(portable).workspace.views.find(v=>v.id===map.id).display.blocks.length,3);
  await writeFile(dir+'/Downlink-review.json',portable);
}
const server=await start({host:'127.0.0.1',port:0,offline:true,preloadCatalog:false});
let browser,page,hud;
const errors=[];
const api=(key,...args)=>page.evaluate(([name,...a])=>orbitalGraphics[name](...a),[key,...args]);
const style=display=>api('styleComparison',0,{display});
const shot=name=>page.screenshot({path:dir+'/readout-'+name+'.png'});
const linked='EAST   /   ROUTE 2\nMargin  {value:downlink-path2-margin|1} dB\n{clock} UTC';
async function open(blocks){
  await api('openComparison',{source:'saved',viewId:'surface',mode:'fixed',time:p.start,fps:4,bindings:null,
    layers:{track:false,labels:false},display:{blocks,legendVisible:false,paths:[],geometry:[],panelGap:6}});
  hud=page.locator('.sd-scene>.of-readouts');
  await hud.waitFor();
}
const info=()=>api('readouts',{comparison:0,waitForRender:true});
async function wait(time,count){
  const r=await info();
  assert.equal(r.time,time);assert.equal(r.blocks.length,count);
}
async function capture(name,floatingPlacement,width=780,height=380,fit='contain'){
  const [file,counts]=await Promise.all([page.waitForEvent('download'),page.evaluate(async settings=>{
    const blob=await orbitalGraphics.captureComparison(0,{...settings,format:'png',annotations:true});
    const url=URL.createObjectURL(blob);
    Object.assign(document.createElement('a'),{href:url,download:'readouts.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    const image=await createImageBitmap(blob),canvas=document.createElement('canvas');
    canvas.width=image.width;canvas.height=image.height;
    const c=canvas.getContext('2d',{willReadFrequently:true});
    c.drawImage(image,0,0);image.close();
    const data=c.getImageData(0,0,canvas.width,canvas.height).data;
    let pink=0,green=0,yellow=0;
    for(let i=0;i<data.length;i+=4){
      const [r,g,b]=[data[i],data[i+1],data[i+2]];
      if(r>155&&b>155&&g<95)pink++;
      if(g>170&&r<90&&b<125)green++;
      if(r>185&&g>185&&b<95)yellow++;
    }
    return {pink,green,yellow};
  },{width,height,floatingPlacement,fit})]);
  await file.saveAs(dir+'/readout-'+name+'.png');
  return counts;
}
async function leaders(){
  await page.locator('#st-views').click();
  const form=page.locator('#st-window');
  await form.locator('summary').filter({hasText:'On-screen text'}).click();
  await form.getByText('＋ Add text').click();
  await form.locator('[name=blockText]').last().fill(linked);
  await form.locator('summary').filter({hasText:'Layout & content'}).last().click();
  const field=k=>form.locator('[name=panel-'+k+']').last();
  await field('free').check();
  await field('object').selectOption('point:east');
  assert.equal(await field('parkX').isVisible(),false);
  await field('offscreen').selectOption('park');
  await field('parkX').fill('20');await field('parkY').fill('82');
  await field('followHidden').check();
  await field('leaderInk').selectOption('custom');
  await field('leaderColor').fill('#ff00ff');
  await field('leaderWidth').fill('3');
  await field('leaderOpacity').fill('95');
  await field('leaderPattern').selectOption('dashed');
  await field('leaderTip').selectOption('ring');
  await field('tipDiameter').fill('16');
  await field('x').fill('-50');await field('y').fill('-42');
  await field('width').fill('182');
  await field('crowding').selectOption('shrink');
  await field('minScale').fill('65');await field('priority').fill('-2');
  await field('condition').selectOption('reservation');
  await field('priorityBoost').fill('8');
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  await page.locator('#studio>.of-readouts .of-leader:visible').waitFor();
  const blocks=(await api('status')).display.blocks;
  const panel=blocks[0].panel;
  assert.equal(panel.offscreen,'park');assert.equal(panel.followHidden,true);
  assert.equal(panel.parkX,20);assert.equal(panel.parkY,82);
  assert.equal(panel.leaderPattern,'dashed');assert.equal(panel.leaderColor,'#ff00ff');
  assert.equal(panel.leaderTip,'ring');assert.equal(panel.tipDiameter,16);
  assert.equal(panel.minScale,65);assert.equal(panel.priority,-2);assert.equal(panel.priorityBoost,8);
  assert.equal(panel.condition,'reservation');
  await shot('station');
  map.display.blocks=blocks;
  const portable=exportScenario(p,{includePrivate:true});
  const loaded=importScenario(portable).workspace.views.find(v=>v.id===map.id);
  assert.deepEqual(loaded.display.blocks,blocks);
  await writeFile(dir+'/Handover-readouts.json',portable);
  await open(blocks);
  const line=hud.locator('i.of-leader:visible');
  await line.waitFor();
  assert.equal(await line.evaluate(n=>getComputedStyle(n,'::before').width),'16px');
  const tips={};
  for(const leaderTip of ['ring','dot']){
    await style({blocks:[{...blocks[0],panel:{...panel,leaderPattern:'solid',leaderTip}}]});
    await info();
    tips[leaderTip]=(await capture(leaderTip,'viewer',470,620)).pink;
  }
  await style({blocks:[{...blocks[0],panel:{...panel,leaderTip:'none'}}]});
  await info();
  const inks={};
  for(const leaderPattern of ['dashed','solid','dotted']){
    if(leaderPattern!=='dashed')await style({blocks:[{...blocks[0],panel:{...panel,leaderTip:'none',leaderPattern}}]});
    await page.waitForFunction(pattern=>{
      const n=document.querySelector('.sd-scene .of-leader');
      return n?.ink?.pattern===pattern&&!!n.style.background&&parseFloat(n.style.width)>10;
    },leaderPattern);
    const css=await line.evaluate(n=>[getComputedStyle(n).height,getComputedStyle(n).opacity,n.style.background]);
    assert.deepEqual(css.slice(0,2),['3px','0.95']);
    if(leaderPattern!=='solid')assert.match(css[2],/gradient/);
    inks[leaderPattern]=(await capture(leaderPattern,'viewer',470,620)).pink;
  }
  await style({blocks:[{...blocks[0],panel:{...panel,leaderOpacity:0}}]});
  await line.waitFor({state:'hidden'});
  inks.none=(await capture('none','viewer',470,620)).pink;
  console.log('Leader pixels',inks);
  console.log('Endpoint pixels including solid line',tips);
  assert.ok(tips.dot>tips.ring&&tips.ring>inks.solid);
  assert.ok(inks.solid>inks.dashed&&inks.dashed>inks.dotted&&inks.dotted>inks.none+10);
}
function limbFixture(){
  const sat='sat:3000000403',cam=degrees=>({view:'globe',rotation:[0,Math.sin(degrees*Math.PI/360),0,Math.cos(degrees*Math.PI/360)],zoom:0,inertial:false});
  const panel={object:sat,free:true,followHidden:true,x:22,y:-38,width:146,leaderWidth:1.5,leaderOpacity:100,leaderInk:'custom',
    leaderTip:'ring',tipDiameter:9,leaderColor:'#ffbd68',offscreen:'park',parkX:4,parkY:79,priority:5,crowding:'shrink',minScale:60};
  const card={text:'ARC  /  {attachment}\n{altitude|0} km · {clock}',subject:sat,size:11,ink:'#88e3ff',background:89,panel};
  const optional={text:'In sight',ink:'#ffbb66',panel:{...panel,priority:0,offscreen:'hide',followHidden:false}};
  const display={blocks:[card,optional],legendVisible:false,paths:[],geometry:[],panelGap:5};
  const layers={track:false,labels:false,locations:false,satellites:false};
  const shots=[{name:'Departure',offset:0,step:1.25,duration:30,transition:'linear',from:cam(0),to:cam(150)},
    {name:'Return',offset:28.75,step:-1.25,duration:28.75,transition:'linear',from:cam(143.75),to:cam(0)}];
  return {card,optional,display,layers,cam,panel,shots};
}
async function limbMain(){
  const initial=await api('status');
  assert.equal(initial.display.blocks[0].panel.leaderTip,'ring');
  assert.equal(initial.display.capturePresets[0].settings.shots.length,2);
  await shot('limb-main');
  await sweepMovie('Limb-main',null,Math.hypot(1,1/(.695*Math.tan(24*Math.PI/180))));
  assert.equal((await api('status')).time,initial.time);
  await page.waitForFunction(async()=>!!(await orbitalGraphics.readouts()).blocks[0]?.text?.includes('In view'));
  console.log('Main presentation restored readout',(await api('readouts')).blocks[0]);
}
async function skyMask(){
  const {card}=limbFixture();
  const display={blocks:[{...card,text:'ARC / {attachment}\n{elevation|2}°'}],legendVisible:false,paths:[],geometry:[]};
  await api('openComparison',{source:'sky',observer:'point:west',mode:'fixed',time:p.start,fps:4,
    layers:{track:false,labels:false,satellites:false},display});
  hud=page.locator('.sd-scene>.of-readouts');await hud.waitFor();
  const a=(await info()).blocks[0];
  assert.match(a.text,/In view/);
  const elevation=Number.parseFloat(a.text.split('\n')[1]);
  assert.ok(elevation>0&&elevation<89);
  for(const delta of [.01,-.01]){
    await api('styleComparison',0,{minElevation:elevation+delta});
    const b=(await info()).blocks[0];
    assert.equal(!!b.parked,delta>0);
    assert.equal(b.text.split('\n')[1],a.text.split('\n')[1]);
    assert.equal(await hud.locator('.of-leader:visible').count(),delta>0?0:1);
    assert.ok((await page.locator('.sd-scene').innerText()).includes((elevation+delta).toFixed(2)+'°+'));
    assert.equal((await api('comparisons'))[0].camera.minElevation,elevation+delta);
    await shot(delta>0?'sky-masked':'sky-visible');
    console.log('Sky elevation and mask',elevation,elevation+delta,b.text);
  }
}
async function horizon(){
  const {card,optional,display,layers,cam,panel,shots}=limbFixture();
  await api('openComparison',{source:'globe',camera:cam(0),layers,display,mode:'fixed',time:p.start,fps:4});
  hud=page.locator('.sd-scene>.of-readouts');await hud.waitFor();
  const line=hud.locator('i.of-leader:visible'),box=hud.locator('.of-floating').first();
  async function check(parked,other=false){
    const {blocks:[a,b]}=await info();
    assert.equal(a.visible,true);assert.equal(!!a.parked,parked);
    assert.equal(b.visible,other);assert.equal(b.text,other?'In sight':null);
    assert.ok(a.text.includes(parked?'Out of view':'In view'),a.text);
    assert.ok(a.text.includes('550 km'),a.text);
    assert.equal(await line.count(),parked?0:other?2:1);
  }
  const turn=async deg=>api('styleComparison',0,{camera:cam(deg)});
  await check(false);
  await api('styleComparison',0,{layers:{satellites:true}});
  await check(false,true);
  await shot('limb-near');
  // At the ascending node both radii are equatorial. A tangent from each
  // endpoint gives an independent critical separation for the sight line.
  const surface=page.locator('.sd-scene canvas').first();
  const [w,h]=await surface.evaluate(c=>[c.width,c.height]);
  const eye=Math.hypot(1,1/(.695*Math.tan(24*Math.PI/180)*Math.min(w/h,1)));
  const days=p.start/86400000-10957.5;
  const gst=(280.46061837+360.98564736629*days)%360;
  const limb=(Math.acos(1/eye)+Math.acos(6378.137/6928.137))*180/Math.PI+90-gst;
  console.log('Ascending node, tangent limit',limb,'degrees, pane',w,h);
  for(const delta of [-.05,.05,-.05,.05]){
    await turn(limb+delta);await check(delta>0,delta<0);
  }
  await shot('limb-far');
  const rect=await box.boundingBox();await box.press('ArrowRight');
  await page.waitForFunction(x=>document.querySelector('.sd-scene .of-floating').getBoundingClientRect().x>x+6,rect.x);
  const changed=(await api('comparisons'))[0].display.blocks[0].panel;
  assert.ok(changed.parkX>4);assert.equal(changed.x,panel.x);assert.equal(changed.y,panel.y);
  await api('styleComparison',0,{layers, camera:cam(0)});
  await check(false);
  // A camera cut mid-drag must release the pointer and keep both saved offsets.
  const r=await box.boundingBox();await page.mouse.move(r.x+10,r.y+9);await page.mouse.down();
  await page.mouse.move(r.x-25,r.y+22);
  await turn(150);await check(true);await page.mouse.up();
  assert.deepEqual((await api('comparisons'))[0].display.blocks[0].panel,changed);
  // In the viewer the object is visible near the left limb. A tall crop
  // excludes the anchor. Refit must remove its connector and retain the card.
  await turn(65);await check(false);
  const probe={...card,ink:'#00ff22',panel:{...changed,leaderColor:'#ff00ff'}};
  await style({blocks:[probe]});await info();
  const crop=await capture('limb-crop','frame',158,480,'crop');
  assert.equal(crop.pink,0);assert.ok(crop.green>30);
  await style({blocks:[{...probe,panel:{...probe.panel,offscreen:'hide'}}]});await info();
  const hidden=await capture('limb-hide','frame',158,480,'crop');
  console.log('Cropped export, parked and hidden',crop,hidden);
  assert.equal(hidden.pink,0);assert.equal(hidden.green,0);
  await style({blocks:[{...card,panel:changed},optional]});
  await turn(0);await check(false);
  await sweepMovie('Limb-review',shots,eye);
  await check(false);assert.equal((await info()).time,p.start);
}
// Independent analytic solution for the fixture's 550 km inclined circular
// orbit. Scale the pole to a unit sphere and compare the angular separation
// with the sum of tangent angles. No projected viewer positions are inputs.
function arcClearance(frame,eye){
  const n=Math.min(frame,48-frame),seconds=1.25*n,rad=Math.PI/180;
  const days=(p.start+seconds*1000)/86400000-10957.5;
  const camera=(6.25*n+280.46061837+360.98564736629*days)*rad;
  const a=6378.137+550,u=seconds*Math.sqrt(398600.4418/a**3);
  const x=Math.cos(u),y=Math.sin(u)*Math.cos(30*rad),z=Math.sin(u)*.5/(1-1/298.257223563);
  const length=Math.hypot(x,y,z);
  const separation=Math.acos((x*Math.sin(camera)-y*Math.cos(camera))/length);
  return (Math.acos(1/eye)+Math.acos(6378.137/(a*length))-separation)/rad;
}
async function sweepMovie(name,shots,eye){
  const [file,decoded]=await Promise.all([page.waitForEvent('download',{timeout:75000}),page.evaluate(async shots=>{
    const width=shots?384:896,height=shots?480:504,fps=12;
    const b=shots?await orbitalGraphics.captureComparison(0,{format:'webm',width,height,fps,fit:'contain',annotations:true,floatingPlacement:'frame',shots}):
      await orbitalGraphics.capture({preset:'Around the limb'});
    const url=URL.createObjectURL(b),v=document.createElement('video');
    Object.assign(document.createElement('a'),{href:url,download:'horizon.webm'}).click();
    try{
      await new Promise((ok,fail)=>{v.onloadeddata=ok;v.onerror=()=>fail(Error(v.error.message));v.src=url;});
      const c=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
      const counts=[],preview=[];
      for(let i=0;i<49;i++){
        await new Promise((ok,fail)=>{v.onseeked=ok;v.onerror=()=>fail(Error(v.error.message));v.currentTime=(i+.25)/fps;});
        c.drawImage(v,0,0);const data=c.getImageData(0,0,width,height).data;
        let line=0,parked=0;
        for(let j=0;j<data.length;j+=4){
          const r=data[j],g=data[j+1],b=data[j+2];
          if(r>192&&g>126&&g-b>45&&r-g>30)line++;
          if(j>width*height*4*.75&&b>145&&g>135&&b-r>55)parked++;
        }
        counts.push([line,parked]);
        if([8,24].includes(i)){
          const img=await c.canvas.convertToBlob();
          preview.push(await new Promise(ok=>{const reader=new FileReader();reader.onload=()=>ok(reader.result.split(',')[1]);reader.readAsDataURL(img);}));
        }
      }
      return {duration:v.duration,counts,preview,size:[v.videoWidth,v.videoHeight]};
    }finally{URL.revokeObjectURL(url);}
  },shots)]);
  await file.saveAs(dir+'/'+name+'.webm');
  for(const [i,image] of decoded.preview.entries())await writeFile(dir+'/'+(shots?'Limb':name)+'-'+(i?'far':'near')+'.png',Buffer.from(image,'base64'));
  console.log('Camera sweep, leader and parked ink',decoded.duration,decoded.counts);
  assert.deepEqual(decoded.size,shots?[384,480]:[896,504]);
  assert.ok(Math.abs(decoded.duration-49/12)<.002);
  const clearances=decoded.counts.map((_,i)=>arcClearance(i,eye));
  console.log('Expected visible frames',clearances.filter(x=>x>0).length,'minimum angular margin',Math.min(...clearances.map(Math.abs)));
  for(const [i,[line,parked]] of decoded.counts.entries()){
    const inView=clearances[i]>0;
    assert.ok(inView?line>50:line<25&&parked>180,'frame '+i);
  }
}
async function plots(){
  await page.locator('#st-views').click();
  const form=page.locator('#st-window'),item=k=>form.locator('[name=panel-'+k+']').last();
  await form.locator('summary').filter({hasText:'On-screen text'}).click();
  await form.getByText('＋ Add text').click();
  await form.locator('[name=blockText]').last().fill('ARC  /  ROUTE 2    ·    Margin');
  await form.locator('summary').filter({hasText:'Layout & content'}).last().click();
  await item('kind').selectOption('trend');
  await item('source').selectOption('value:downlink-path2-margin');
  await item('sampling').selectOption('scenario');
  await item('free').check();
  await item('snap').uncheck();
  await item('x').fill('6');await item('y').fill('6');
  await item('plotHeight').fill('96');await item('width').fill('244');
  await form.getByRole('button',{name:'Apply view',exact:true}).click();
  const card=page.locator('#studio>.of-readouts .of-floating').first(),plot=card.locator('canvas');
  const size=async(w,h)=>{
    await page.waitForFunction(([w,h])=>{
      const el=document.querySelector('#studio>.of-readouts .of-floating'),graph=el?.querySelector('canvas');
      return el?.offsetWidth===w&&graph?.offsetHeight===h&&graph.height===Math.round(h*devicePixelRatio);
    },[w,h]);
    assert.equal(Number(await item('plotHeight').inputValue()),h);
    assert.equal((await api('status')).display.blocks[0].panel.plotHeight,h);
  };
  await plot.waitFor();await size(244,96);
  await card.press('Shift+ArrowDown');await size(244,104);
  const drag=async cancel=>{
    const r=await card.locator('.of-grip').boundingBox(),x=r.x+r.width/2,y=r.y+r.height/2;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+38,y+23,{steps:3});
    assert.equal(await plot.evaluate(n=>n.offsetHeight),127);
    if(cancel)await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  await drag(true);await size(244,104);
  await drag(false);await size(282,127);
  await card.press('Shift+ArrowUp');await size(282,119);
  await card.locator('small').filter({hasText:/dB.*…/}).waitFor();
  await shot('plot');
  const blocks=(await api('status')).display.blocks;
  await open(blocks);await wait(p.start,1);
  assert.equal(await hud.locator('.of-floating canvas').evaluate(n=>n.offsetHeight),119);
  await hud.locator('.of-floating').press('Shift+ArrowDown');
  await page.waitForFunction(()=>document.querySelector('.sd-scene .of-floating canvas')?.offsetHeight===127);
  await capture('plot-export','frame',460,630);
  const current=(await api('comparisons'))[0].display;
  assert.equal(current.blocks[0].panel.plotHeight,127);
  assert.equal((await api('status')).display.blocks[0].panel.plotHeight,119);
  const large=structuredClone(current.blocks);
  large[0].panel.plotHeight=1e9;
  await style({blocks:large});await wait(p.start,1);
  const bound=await hud.locator('.of-floating canvas').evaluate(n=>[n.height,innerHeight*devicePixelRatio]);
  assert.ok(bound[0]<=bound[1]);
  console.log('Keyboard, drag, Escape and comparison heights 119 and 127 px. Oversized request bounded',bound);
}
async function priority(){
  const card=(name,index,ink,priority,extra={})=>({
    text:[name,'','EAST TERMINAL','ARC / DOWNLINK','','Link margin','{value:downlink-path'+index+'-margin|2} dB','{clock} UTC'].join('\n'),
    size:15,ink,background:92,panel:{free:true,x:3,y:3,width:182,priority,crowding:'hide',...extra}
  });
  const blocks=[card('ROUTE  03',3,'#00ff22',3),card('ROUTE  02',2,'#ffff00',0,{condition:'reservation',accent:'#ffcc22',priorityBoost:10})];
  await open(blocks);await wait(p.start,2);
  const t=p.start;
  console.log('Pane',await hud.boundingBox());
  for(const [ms,winner] of [[0,0],[45374,0],[45375,1],[128624,1],[128625,0],[60000,1],[0,0]]){
    await api('styleComparison',0,{mode:'fixed',time:t+ms});
    await wait(t+ms,2);
    const result=await info(),rows=result.blocks;
    console.log('At',ms,result.time-t,rows.map(r=>r.visible));
    assert.equal(rows[winner].visible,true);assert.ok(rows[1-winner].crowded);
    assert.equal(rows[1-winner].text,null);
    assert.equal(await hud.locator('.of-floating:visible').count(),1);
    if(ms===60000)await shot('reserved');
  }
  const small=await capture('viewer','viewer'),wide=await capture('refit','frame');
  console.log('Crop visibility',small,wide);
  assert.ok(small.green>20&&wide.green>20&&wide.yellow>small.yellow+50);
  assert.equal((await info()).blocks[1].crowded,true);
  const compact=[blocks[0],{...blocks[1],panel:{...blocks[1].panel,crowding:'shrink',minScale:42}}];
  await style({blocks:compact});
  const scaled=(await info()).blocks[1].scale;
  assert.ok(scaled>=.42&&scaled<1);
  const loc=hud.locator('.of-floating').last();
  const r=await loc.boundingBox(),a=await hud.locator('.of-floating').first().boundingBox();
  assert.ok(r.y>=a.y+a.height-.1||r.x>=a.x+a.width-.1);
  await shot('small');
  const scaledExport=await capture('expanded','frame');
  console.log('Refit after shrink',scaledExport);
  assert.ok(Math.abs(scaledExport.yellow-wide.yellow)<15);
  await page.setViewportSize({width:1080,height:900});
  await page.waitForFunction(()=>document.querySelector('.sd-scene .of-floating:last-child')?.dockScale===1);
  console.log('Temporary scale',scaled,'restored width',(await loc.boundingBox()).width);
  assert.ok(Math.abs((await loc.boundingBox()).width-182)<1);
  assert.equal(await page.evaluate(async()=>{
    const c=new AbortController();
    const promise=orbitalGraphics.readouts({comparison:0,waitForRender:true,signal:c.signal});
    c.abort();
    try{await promise;return 'completed';}catch(e){return e.name;}
  }),'AbortError');
  await shot('expanded-view');
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize(group==='briefing'?{width:1140,height:750}:{width:1020,height:710});
  await page.goto(server.url+'/?mode=analysis&graphicsApi=1&earthMemory=compact',{waitUntil:'domcontentloaded'});
  if(group==='limb-main'){
    const {cam,layers,card,shots}=limbFixture();
    const main=p.workspace.views.find(v=>v.id==='main');
    p.name='Arc • Around the limb';p.workspace.activeView=main.id;
    main.camera={...main.camera,...cam(0)};p.camera=main.camera;
    main.layers={...main.layers,...layers};
    main.display={...main.display,paths:[],geometry:[],legendVisible:false,blocks:[
      {...card,size:18,panel:{...card.panel,width:238,parkX:5,parkY:80,x:14,y:-35,leaderWidth:3.5,tipDiameter:15}}],
      capturePresets:[{name:'Around the limb',settings:{format:'webm',width:896,height:504,fit:'crop',annotations:true,floatingPlacement:'frame',fps:12,shots}}]};
    const portable=exportScenario(p,{includePrivate:true});
    assert.equal(importScenario(portable).workspace.activeView,'main');
    await writeFile(dir+'/Limb-review.json',portable);
  }
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await chooser.setFiles({name:'readouts.json',mimeType:'application/json',buffer:Buffer.from(exportScenario(p,{includePrivate:true}))});
  if(group==='limb-main')await page.locator('#studio>.of-readouts .of-leader:visible').waitFor();
  else await page.locator('#world-map').waitFor();
  if(group==='briefing'){
    const before=await api('status');
    await page.locator('#studio>.of-readouts .of-leader:visible').waitFor();
    await shot('briefing');
    const [file,frames]=await Promise.all([page.waitForEvent('download'),page.evaluate(async()=>{
      const movie=await orbitalGraphics.capture({preset:'Downlink review'});
      const url=URL.createObjectURL(movie),video=document.createElement('video');
      video.muted=true;
      Object.assign(document.createElement('a'),{href:url,download:'pass.webm'}).click();
      try{
        await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=()=>reject(Error(video.error.message));video.src=url;});
        const c=new OffscreenCanvas(640,384).getContext('2d',{willReadFrequently:true});
        const rows=[],preview=[];
        for(const i of [0,9,10,25,26,35]){
          await new Promise((resolve,reject)=>{video.onseeked=resolve;video.onerror=()=>reject(Error(video.error.message));video.currentTime=(i+.4)/6;});
          c.drawImage(video,0,0);
          const pixels=c.getImageData(0,0,640,384).data;
          let mint=0,amber=0;
          for(let k=0;k<pixels.length;k+=4){
            const r=pixels[k],g=pixels[k+1],b=pixels[k+2];
            if(g>145&&g-r>62&&b-r>40&&g>b)mint++;
            if(r>154&&r-b>56&&g>101&&g-b>20&&r>g+20)amber++;
          }
          rows.push({i,mint,amber});
          if(i===9||i===10){
            const blob=await c.canvas.convertToBlob();
            preview.push(await new Promise((resolve,reject)=>{
              const reader=new FileReader();
              reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);
              reader.readAsDataURL(blob);
            }));
          }
        }
        return {duration:video.duration,size:[video.videoWidth,video.videoHeight],rows,preview};
      }finally{URL.revokeObjectURL(url);}
    })]);
    await file.saveAs(dir+'/Downlink-review.webm');
    for(const [i,data] of frames.preview.entries())await writeFile(dir+'/Downlink-'+(i+9)+'.png',Buffer.from(data,'base64'));
    delete frames.preview;
    console.log('Decoded handover',frames);
    assert.deepEqual(frames.size,[640,384]);assert.ok(Math.abs(frames.duration-6)<.001);
    for(const {i,mint,amber} of frames.rows)assert.ok(i>=10&&i<=25?mint>amber:amber>mint);
    assert.equal((await api('status')).time,before.time);
  }else if(group==='priority')await priority();
  else if(group==='horizon')await horizon();
  else if(group==='limb-main')await limbMain();
  else if(group==='sky-mask')await skyMask();
  else if(group==='leaders')await leaders();
  else if(group==='plots')await plots();
  else throw Error('Choose priority, leaders, plots, horizon, sky-mask, limb-main or briefing');
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(errors);await shot(group+'-error');throw e;
}finally{await browser?.close();await server.close();}
