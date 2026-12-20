import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {guardGraphics} from './guard-graphics.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {start} from '../server.mjs';
import {globeRotation} from '../public/orbit-camera.mjs';
import {gstime} from 'satellite.js';
import {measureSurface,surfaceVertex} from '../public/surface-geodesy.mjs';
guardGraphics(import.meta.url);
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-range';
const mode=process.env.ORBITAL_EXPORT_GROUP??'studio',live=mode==='live',movie=mode==='movie',reopen=mode==='reopen'||movie;
await mkdir(dir,{recursive:true});
const app=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[],l=s=>page.locator(s),click=id=>l('#'+id).click();
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const shot=name=>page.screenshot({path:dir+'/Sounding-'+mode+'-'+name+'.png'});
const api=(name,...args)=>page.evaluate(([name,args])=>orbitalGraphics[name](...args),[name,args]);
const epoch=Date.UTC(2027,5,19,12);
const fill=async(root,fields)=>{for(const [k,v] of Object.entries(fields))await l(root+' [name="'+k+'"]').fill(String(v));};
async function capture(name,comparison){
  const [file,ink]=await Promise.all([page.waitForEvent('download'),page.evaluate(async comparison=>{
    const options={format:'png',width:comparison?768:1024,height:comparison?768:576,fit:comparison?'crop':'contain',annotations:true};
    const g=orbitalGraphics,b=await(comparison?g.captureComparison(0,options):g.capture(options));
    const url=URL.createObjectURL(b);
    Object.assign(document.createElement('a'),{href:url,download:'Range.png'}).click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
    const image=await createImageBitmap(b);
    const c=new OffscreenCanvas(image.width,image.height).getContext('2d');
    c.drawImage(image,0,0);image.close();const {data}=c.getImageData(0,0,options.width,options.height);
    let left=0,right=0;
    for(let i=0;i<data.length;i+=4){
      if(data[i]>195&&data[i+1]<150&&data[i+2]>140){
        if((i/4)%options.width<options.width/2)left++;else right++;
      }
    }
    return {left,right};
  },comparison)]);
  await file.saveAs(dir+'/Sounding-'+name+'.png');console.log(name,ink);
  assert.ok(ink.left+ink.right>100);
  if(!comparison)assert.ok(ink.left>30&&ink.right>30);
}
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  await page.setViewportSize({width:1050,height:675});page.setDefaultTimeout(9500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(app.url+'/?earthMemory=compact&graphicsApi=1&'+(live?'sat=25544':'mode=analysis'),{waitUntil:'domcontentloaded'});
  if(live){
    await globeReady(page);
    await click('orbit-custom-rate');await button(page,'Pause here').click();
    await click('map-options');
  }else if(reopen){
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('st-import')]);
    await chooser.setFiles(dir+'/Sounding.json');await l('#world-map').waitFor();
  }else{
    await fill('#st-create',{name:'Sounding · Bering survey',epoch:'2027-06-19T12:00',start:'2027-06-19T12:00',end:'2027-06-20T12:00'});
    await l('#st-create [type=submit]').click();await click('st-insert');await click('st-vehicle');
    await l('#mission [name=sourceType]').selectOption('elliptical');
    await l('#mission [name=propagator]').selectOption('two-body');
    const raan=(gstime(new Date(epoch))*180/Math.PI+178)%360;
    await fill('#mission',{vehicleName:'Sounding 1',perigeeKm:610,apogeeKm:615,inclination:90,raan,argument:0,anomaly:60});
    await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
    await click('st-views');await click('st-add-map');await fill('#st-window',{name:'Bering transect'});
    await button(l('#st-window'),'Add window').click();await l('#world-map').waitFor();await click('st-views');
  }
  if(!reopen){
    const form=l(live?'#live-graphics':'#st-window');
    const field=k=>form.locator('[name="geo-'+k+'"]').last();
    await form.locator('summary').filter({hasText:'Vectors & geometry'}).click();
    await form.getByText('＋ Add geometry').click();
    await field('kind').selectOption('range');
    assert.equal(await field('origin').locator('[value="earth"]').count(),0);
    if(live)await field('origin').selectOption('@selected');
    else assert.match(await field('origin').inputValue(),/^sat:/);
    await field('km').fill('1900');await field('bearing').fill('50');await field('sweep').fill('260');
    await field('levels').fill('25, 50, 75');await field('ringDigits').fill('0');
    await field('ringUnit').selectOption('nmi');await field('caption').fill('Survey');
    await field('color').fill('#ff85be');await field('width').fill('2.5');
    await field('sweep').evaluate(n=>n.scrollIntoView({block:'center'}));await shot('editor');
    if(live){
      await form.locator('summary').filter({hasText:'Data effects'}).last().click();
      await button(form,'＋ Add effect').last().click();await field('effect-effect').selectOption('length');
      await field('effect-id').selectOption('@live:altitude');
      for(const [k,v] of Object.entries({low:0,high:1000,min:200,max:2200}))await field('effect-'+k).fill(String(v));
      await click('layer-close');
    }else{
      await button(form,'Inspect effects…').last().click();
      const dlg=page.getByRole('dialog',{name:'Guide inspector'});
      await dlg.getByText(/WGS84 center/).waitFor();await shot('inspector');
      const [report]=await Promise.all([page.waitForEvent('download'),button(dlg,'Export range CSV').click()]);
      await report.saveAs(dir+'/Sounding.csv');
      await button(dlg,'Close').click();await button(form,'Apply view').click();
    }
    await page.waitForFunction(()=>orbitalGraphics.status().display?.geometry?.at(-1)?.kind==='range');
  }
  const index=(await api('status')).display.geometry.length-1;
  const audit=await api('inspectGeometry',index);
  const lines=audit.primitives;
  assert.equal(lines.length,6);
  const {center}=lines[0];
  console.log('Center',center,'radii',lines.map(p=>p.radiusKm??p.bearingDeg));
  assert.equal(lines[3].radiusKm,audit.style.km);
  let worst=0;
  for(const p of lines.slice(0,4))for(const v of p.points){
    const measured=measureSurface({vertices:[surfaceVertex(...center),v]}).lengthKm;
    worst=Math.max(worst,Math.abs(measured-p.radiusKm));
  }
  console.log('Largest inverse error km',worst);assert.ok(worst<1e-7);
  await writeFile(dir+'/Sounding-'+mode+'.json',JSON.stringify(audit));
  if(live){
    assert.equal(audit.steps[0].status,'applied');
    assert.ok(Math.abs(200+2*audit.steps[0].value-audit.style.km)<1e-7);
    const moved=await api('inspectGeometry',index,{time:audit.time+120000});
    assert.notDeepEqual(moved.primitives[0].center,center);assert.notEqual(moved.style.km,audit.style.km);
    const observer=await api('inspectGeometry',{kind:'range',origin:'@observer',km:350});
    assert.equal(observer.primitives.length,1);
    await click('globe-center');
    await page.waitForFunction(()=>{
      const q=orbitalGraphics.status().camera.rotation,prev=window.previousPose;
      window.previousPose=q;
      return prev&&q.every((x,i)=>Math.abs(x-prev[i])<1e-7);
    },null,{polling:150});
    await shot('live');
  }else if(!reopen){
    assert.ok(Math.abs(center[1]-178)<.1);
    const csv=await readFile(dir+'/Sounding.csv','utf8');
    assert.equal(csv,await page.evaluate(a=>orbitalGraphics.rangeCSV(a),audit));
    const data=csv.trim().split('\r\n').slice(1).map(row=>row.split(','));
    assert.equal(data.length,lines.reduce((n,l)=>n+l.points.length,0));
    assert.ok(data.filter(r=>r[4]==='1').length>6);
    for(const row of data){
      assert.equal(Date.parse(row[0]),epoch);
      if(row[2]==='arc')assert.ok(Math.abs(+row[7]-Number(row[8]))<1e-7);
      if(row[3]==='1'&&row[2]==='arc')assert.ok(Math.abs(Number(row[9])-50)<1e-8);
      if(row[3]==='1'&&row[2]==='side')assert.equal(row[9],'');
    }
    console.log('Verified CSV vertices',data.length);
    await capture('map',false);
    const moved=await api('inspectGeometry',index,{time:epoch+600000});
    assert.notDeepEqual(moved.primitives[0].center,center);
    const back=await api('inspectGeometry',index,{time:epoch});
    assert.deepEqual(back.primitives,lines);
    await click('st-files');await l('#st-inspect input[type=checkbox]').check();
    const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
    await file.saveAs(dir+'/Sounding.json');
  }else{
    const earlier=JSON.parse(await readFile(dir+'/Sounding-studio.json','utf8'));
    assert.deepEqual(earlier.primitives,lines);
    if(movie){
      const [file,result]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.evaluate(async()=>{
        const g=orbitalGraphics,times=[];
        const forward={name:'Across the pole',frameCount:37,duration:720,step:20};
        const b=await g.capture({format:'webm',width:896,height:504,fit:'map',fps:12,
          shots:[forward,{...forward,name:'Return',step:-20,offset:720}]},{onFrame:({time})=>times.push(time)});
        const url=URL.createObjectURL(b),video=document.createElement('video');video.muted=true;
        Object.assign(document.createElement('a'),{href:url,download:'Sounding.webm'}).click();
        try{
          await new Promise((ok,bad)=>{video.onloadeddata=ok;video.onerror=bad;video.src=url;});
          const ctx=new OffscreenCanvas(896,504).getContext('2d',{willReadFrequently:true}),rows=[];
          for(let i=0;i<74;i++){
            await new Promise((ok,bad)=>{video.onseeked=ok;video.onerror=bad;video.currentTime=(i+.25)/12;});
            ctx.drawImage(video,0,0);
            const px=ctx.getImageData(0,0,896,504).data;
            // WebM chroma subsampling desaturates thin strokes. Test the
            // location of all four arcs in addition to their overall ink.
            const pink=j=>px[j]>125&&px[j]-px[j+1]>35&&px[j+2]-px[j+1]>10;
            let count=0,edge=0,center=0;
            for(let j=0;j<px.length;j+=4)if(pink(j)){
              const x=(j/4)%896;count++;
              if(x<175||x>721)edge++;
              if(Math.abs(x-448)<175)center++;
            }
            const {primitives}=await g.inspectGeometry(0,{time:times[i]});
            const fractions=primitives.slice(0,4).map(p=>{
              let matched=0;
              for(const v of p.points){
                const [lat,lon]=g.surfaceCoordinates(v);
                const x=Math.floor((lon+180)*896/360),y=Math.floor(252-lat*896/360);
                search:for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++)
                  if(pink(4*((y+dy)*896+(x+896+dx)%896))){matched++;break search;}
              }
              return matched/p.points.length;
            });
            rows.push({time:times[i],count,edge,center,fractions});
          }
          return {rows,duration:video.duration};
        }finally{URL.revokeObjectURL(url);video.removeAttribute('src');video.load();}
      })]);
      await file.saveAs(dir+'/Sounding.webm');
      await writeFile(dir+'/Sounding-frames.json',JSON.stringify(result,null,2));
      console.log('Pole crossing',result.duration,result.rows[0],result.rows[36],result.rows[73]);
      console.log('Minimum arc hit ratio',Math.min(...result.rows.flatMap(r=>r.fractions)));
      assert.ok(Math.abs(result.duration-74/12)<.001);
      for(const [i,row] of result.rows.entries()){
        assert.equal(row.time,epoch+Math.min(i,73-i)*20000);
        assert.ok(row.count>75);
        assert.ok(row.fractions.length===4&&row.fractions.every(x=>x>.75),'Arc mismatch at frame '+i);
      }
      assert.ok(result.rows[0].edge>result.rows[0].center*2);
      assert.ok(result.rows[36].center>result.rows[36].edge*2);
      assert.ok(result.rows[73].edge>result.rows[73].center*2);
      assert.equal((await api('status')).time,epoch);
    }else{
    const d=Math.PI/180,rotation=globeRotation(center[1]*d,center[0]*d).toArray();
    const view=await api('openComparison',{source:'globe',mode:'fixed',time:epoch,display:{geometry:[audit.base],legendVisible:false,paths:[],blocks:[]},
      layers:{track:false,labels:false,clouds:false},camera:{view:'globe',rotation,zoom:-1.02,inertial:false}});
    await api('readouts',{comparison:view.index,waitForRender:true});
    const cp=await api('inspectGeometry',0,{comparison:view.index});
    assert.deepEqual(cp.primitives,lines);
    await capture('globe',true);
    await api('closeComparison',view.index);
    }
  }
  assert.deepEqual(errors,[]);
}catch(err){console.log(errors.slice(0,3));if(page)await shot('error').catch(()=>{});throw err;}
finally{await browser?.close();await app.close();}
