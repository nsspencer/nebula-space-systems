import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {launchOptions,livePage,globeReady} from './live-navigation-fixture.mjs';
import {mkdir,readFile} from 'node:fs/promises';
const dir=process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache/graphics-heo';
await mkdir(dir,{recursive:true});
const server=await start({port:0,host:'127.0.0.1',offline:true,preloadCatalog:false});
let browser,page;
const errors=[];
try{
  browser=await chromium.launch(launchOptions);page=await livePage(browser);
  const compact=process.env.ORBITAL_EARTH_MEMORY==='compact';
  if(compact)await page.setViewportSize({width:1140,height:720});
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error'&&!e.text().startsWith('Failed to load resource'))errors.push(e.text().slice(0,320));});
  page.on('console',e=>{if(/webgl|shader|gpu|context lost/i.test(e.text()))console.log(e.text().slice(0,280));});
  const l=s=>page.locator(s),form=l('#st-window'),live=l('#live-graphics');
  const shot=name=>page.screenshot({path:dir+'/'+name+'.png'});
  async function inspectEvent(surface,kind,name,out,shift=false){
    const snapshot=await page.evaluate(()=>orbitalGraphics.pathEvents());
    const bounds=await l(surface).boundingBox();
    const hit=snapshot.groups.find(g=>g.closest.label===kind&&g.closest.x+bounds.x>265&&g.closest.x+bounds.x<845);
    assert.ok(hit);assert.equal(hit.closest.name,'Northern relay A');
    const {x,y}=hit.closest;
    const nearby=await page.evaluate(q=>orbitalGraphics.pathEvents(q),{x,y,radius:10});
    console.log('Event inspection',surface,kind,nearby.groups.length,nearby.groups.map(g=>g.count));
    if(shift)await page.keyboard.down('Shift');
    await page.mouse.click(x+bounds.x,y+bounds.y);
    if(shift)await page.keyboard.up('Shift');
    const dialog=page.getByRole('dialog',{name:'Path event details'});
    await dialog.getByText(name,{exact:true}).waitFor({timeout:2000});
    await shot(out);
    if(nearby.groups.length>1){
      const previous=await dialog.locator('time').textContent();
      await dialog.getByRole('button',{name:'Next',exact:true}).click();
      assert.notEqual(await dialog.locator('time').textContent(),previous);
      await dialog.getByRole('button',{name:'Pause at event',exact:true}).click();
      const target=Math.round(nearby.groups[1].closest.time);
      await page.waitForFunction(t=>Number(document.querySelector('#st-time').value)===t,target,{timeout:3500});
      assert.equal(await page.evaluate(()=>orbitalGraphics.status().time),target);
      await l('#st-time').press('Home');
      await page.waitForFunction(t=>orbitalGraphics.status().time===t,snapshot.time,{timeout:3500});
      return;
    }
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden',timeout:2500});
  }
  const add=async host=>{
    await host.locator('summary').filter({hasText:'Propagated paths'}).click();
    await host.getByText('＋ Add path').click();
    return key=>host.locator('[name="path-'+key+'"]').last();
  };
  const pathPixels=async()=>{
    await l('.of-paths').waitFor();
    await page.waitForFunction(()=>{
      const layer=document.querySelector('.of-path-progress');
      return layer.hidden||layer.textContent.includes('unavailable');
    });
    assert.equal(await l('.of-path-progress').isVisible(),false,await l('.of-path-progress').innerText());
    const n=await l('.of-paths').evaluate(canvas=>{
      const bytes=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let count=0;for(let i=3;i<bytes.length;i+=4)if(bytes[i]>12)count++;return count;
    });
    console.log('Nonempty path pixels',n);assert.ok(n>250);
  };

  await page.goto(server.url+'/?mode=analysis&graphicsApi=1'+(compact?'&earthMemory=compact':''),{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>{
    const proto=CanvasRenderingContext2D.prototype,paint=proto.fillText,clear=proto.clearRect;
    const audit=window.eventAudit={rows:[],n:0};
    const draw=proto.drawImage;
    proto.drawImage=function(source,...args){
      // Observe the exact layer passed to the compositor. The interactive
      // layer is restored asynchronously while PNG encoding completes.
      if(source.classList?.contains('of-paths')&&!this.canvas.isConnected){
        audit.composed=audit.rows.slice();
        if(audit.clips){
          const {camera,time}=orbitalGraphics.status();
          audit.clips.push({map:camera.map,time,rows:audit.composed.map(r=>r.s)});
        }
      }
      return draw.call(this,source,...args);
    };
    proto.clearRect=function(...args){
      if(this.canvas.classList.contains('of-paths'))audit.rows=[];
      return clear.apply(this,args);
    };
    proto.fillText=function(s,x,y,...args){
      if(this.canvas.classList.contains('of-paths')&&/^(AN|DN|Pe|Ap) /.test(s)){
        audit.n++;
        audit.rows.push({s,left:x,right:x+this.measureText(s).width,top:y-7,bottom:y+7});
      }
      return paint.call(this,s,x,y,...args);
    };
  });
  const click=id=>l('#'+id).click();
  const fill=async (host,values)=>{for(const [key,x] of Object.entries(values))await l(host+' [name="'+key+'"]').fill(String(x));};
  await l('#st-create').waitFor({timeout:45000});
  await fill('#st-create',{name:'Northern relay',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-18T00:00'});
  await l('#st-create [type=submit]').click();
  await click('st-insert');await click('st-vehicle');
  await l('#mission [name=sourceType]').selectOption('elliptical');
  await l('#mission [name=propagator]').selectOption('two-body');
  await fill('#mission',{vehicleName:'Northern relay A',perigeeKm:600,apogeeKm:39600,inclination:63.4,raan:42,argument:270,anomaly:175});
  await click('vehicle-add');await l('#st-edit-vehicle').waitFor();
  await click('st-views');
  const field=await add(form);
  const id=await field('target').locator('option').filter({hasText:'Northern relay A'}).first().getAttribute('value');
  await field('target').selectOption(id);await field('frame').selectOption('ECI');
  for(const key of ['apsides','nodes','plane'])await field(key).check();
  await field('eventLabels').selectOption('utc');
  await field('eventColor').fill('#e4fc53');
  await field('eventRadius').fill('4');
  await field('past').fill('0');await field('future').fill('1');await field('dash').selectOption('solid');
  await field('stepSeconds').fill('600');await field('tolerance').fill('0.5');
  await form.locator('[type=submit]').click();
  await click('st-fit-selected');await page.waitForTimeout(920);
  await pathPixels();await shot('heo-globe');
  const utc=await page.evaluate(()=>window.eventAudit.rows.map(r=>r.s));
  console.log('HEO globe UTC',utc);
  assert.ok(utc.includes('Ap 00:09:56Z'));
  await inspectEvent('#orbit-canvas','Ap','Apoapsis','heo-inspect-globe',true);
  await click('st-add-map');await form.locator('summary').filter({hasText:'Propagated paths'}).click();
  await field('past').fill('0');await field('future').fill('4');
  await field('eventLabels').selectOption('relative');
  await field('gradient').check();await field('dash').selectOption('solid');
  await form.locator('[type=submit]').click();await l('#world-map').waitFor();
  await pathPixels();await shot('heo-map');
  const labels=await page.evaluate(()=>{
    const rows=window.eventAudit.rows;
    const boxes=[...document.querySelectorAll('.workspace-markers button>span,#studio>.of-readouts>div')].map(e=>e.getBoundingClientRect()).filter(r=>r.width&&r.height);
    const hits=rows.filter((r,i)=>[...rows.slice(0,i),...boxes].some(b=>r.left<b.right&&b.left<r.right&&r.top<b.bottom&&b.top<r.bottom));
    return {names:rows.map(r=>r.s),hits:hits.length};
  });
  console.log('HEO map event captions',labels);
  assert.equal(labels.hits,0);
  assert.ok(labels.names.length>=2&&labels.names.every(t=>/ \+\d+ s$/.test(t)));
  // Independent two-body timing from the entered apsidal altitudes and
  // mean anomaly. At argument of perigee 270°, AN is at true anomaly 90°.
  const a=6378.137+(39600+600)/2,e=19500/a,n=Math.sqrt(398600.4418/a**3),tau=2*Math.PI;
  let worst=0;
  for(const s of labels.names){
    const [kind,value]=s.split(' '),angle={AN:90,DN:270,Pe:0,Ap:180}[kind]*Math.PI/180;
    const E=Math.atan2(Math.sqrt(1-e*e)*Math.sin(angle),e+Math.cos(angle));
    const delta=n*Number(value)+175*Math.PI/180-(E-e*Math.sin(E));
    worst=Math.max(worst,Math.abs(delta-tau*Math.round(delta/tau))/n);
  }
  console.log('Largest rounded label timing error (s)',worst);
  assert.ok(worst<=.502);
  await inspectEvent('#world-map','DN','Descending node','heo-inspect-map');
  for(const annotations of [true,false]){
    const [download,stats]=await Promise.all([page.waitForEvent('download'),page.evaluate(async annotations=>{
      window.eventAudit.composed=null;
      const blob=await orbitalGraphics.capture({format:'png',width:1140,height:720,annotations,fit:'contain'});
      const image=await createImageBitmap(blob),c=new OffscreenCanvas(1140,720).getContext('2d');
      c.drawImage(image,0,0);image.close();
      let lime=0;
      for(let y=0;y<720;y+=24){
        const bytes=c.getImageData(0,y,1140,24).data;
        for(let i=0;i<bytes.length;i+=4)if(bytes[i]>182&&bytes[i+1]>203&&bytes[i+2]<118&&bytes[i+1]>bytes[i])lime++;
      }
      const link=Object.assign(document.createElement('a'),{download:'image.png',href:URL.createObjectURL(blob)});
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      const rows=window.eventAudit.composed;
      return {annotations,lime,rows:rows.length,collisions:rows.filter((r,i)=>rows.slice(0,i).some(b=>
        r.left<b.right&&b.left<r.right&&r.top<b.bottom&&b.top<r.bottom)).length};
    },annotations)]);
    await download.saveAs(dir+'/heo-'+(annotations?'labeled':'clean')+'.png');
    console.log('Decoded map',stats);
    assert.ok(stats.lime>150);
    assert.equal(stats.collisions,0);
    assert.equal(stats.rows>0,annotations);
    if(annotations)labels.lime=stats.lime;
    else assert.ok(labels.lime>stats.lime+80);
  }
  // Build a two-shot movie through the same controls an analyst uses.
  await form.locator('summary').filter({hasText:'Presentation & export'}).click();
  const control=name=>form.locator('[name="'+name+'"]').first();
  await control('output-format').selectOption('webm');
  for(const [key,value] of Object.entries({width:760,height:480,fps:12,quality:93,duration:460,step:20}))
    await control('output-'+key).fill(String(value));
  await form.getByRole('button',{name:'+ Add shot',exact:true}).click();
  await control('shot-name').fill('Approach');
  for(const part of ['from','to']){
    const menu=control('shot-'+part);
    await menu.focus();
    await menu.selectOption({label:'Current camera'});
  }
  await form.locator('summary').filter({hasText:'Edit end pose'}).first().click();
  for(const [key,value] of Object.entries({lon:46.8,lat:45,zoom:1.8}))await control('shot-to-'+key).fill(String(value));
  await shot('heo-poses');
  await form.getByRole('button',{name:'Add return shot'}).click();
  assert.equal(await form.locator('[name=shot-step]').last().inputValue(),'-20');
  assert.equal(await form.locator('[name=shot-offset]').last().inputValue(),'460');
  await control('export-name').fill('Relay flyby');
  await form.getByRole('button',{name:'Save as new',exact:true}).click();
  const previous=await form.elementHandle();
  await form.locator('[type=submit]').click();
  await page.waitForFunction(el=>!el.isConnected,previous);
  await pathPixels();
  const [movie,review]=await Promise.all([page.waitForEvent('download',{timeout:45000}),page.evaluate(async()=>{
    const before=orbitalGraphics.status(),audit=window.eventAudit;
    audit.clips=[];
    const film=await orbitalGraphics.capture({preset:'Relay flyby'});
    const after=orbitalGraphics.status(),frames=audit.clips;
    delete audit.clips;
    const url=URL.createObjectURL(film);
    Object.assign(document.createElement('a'),{href:url,download:'Northern-relay.webm'}).click();
    const v=document.createElement('video');v.muted=true;
    await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error(v.error.message));v.src=url;});
    const c=new OffscreenCanvas(152,96).getContext('2d',{willReadFrequently:true});
    const sample=[];
    try{
      for(let i=0;i<48;i++){
        await new Promise((resolve,reject)=>{v.onseeked=resolve;v.onerror=()=>reject(Error(v.error.message));v.currentTime=(i+.25)/12;});
        c.drawImage(v,0,0,152,96);sample.push(c.getImageData(0,0,152,96).data);
      }
      const mae=(i,j)=>sample[i].reduce((sum,x,k)=>sum+Math.abs(x-sample[j][k]),0)/sample[i].length;
      return {frames,first:before.time,restored:after.time===before.time&&JSON.stringify(after.camera.map)===JSON.stringify(before.camera.map),
        duration:v.duration,width:v.videoWidth,height:v.videoHeight,change:mae(0,23),maxReverse:Math.max(...Array.from({length:24},(_,i)=>mae(i,47-i)))};
    }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
  })]);
  await movie.saveAs(dir+'/Northern-relay.webm');
  const {frames,...summary}=review;
  console.log('Decoded movie',summary);
  assert.equal(frames.length,48);
  for(let i=0;i<48;i++){
    const {time,map,rows}=frames[i],j=Math.min(i,47-i),t=j/23,u=t*t*(3-2*t);
    assert.equal(time,review.first+j*20000);
    assert.ok(Math.abs(map.x-(.5+.13*u))<1e-8&&Math.abs(map.y-(.5-.25*u))<1e-8&&Math.abs(map.zoom-1.8**u)<1e-8);
    assert.ok(rows.includes('Ap +'+(596-j*20)+' s'),'Expected upcoming apogee in '+JSON.stringify(frames[i]));
  }
  assert.deepEqual([review.width,review.height,review.duration,review.restored],[760,480,4,true]);
  assert.ok(review.change>3&&review.maxReverse<review.change/4);
  await click('st-files');await l('#st-inspect input[type=checkbox]').check();
  const [file]=await Promise.all([page.waitForEvent('download'),click('st-export')]);
  await file.saveAs(dir+'/Northern-relay.json');
  const project=JSON.parse(await readFile(dir+'/Northern-relay.json','utf8')).project;
  assert.ok(project.workspace.views.some(v=>v.display?.paths?.some(p=>p.target===id&&p.future===4&&p.eventLabels==='relative')));
  assert.ok(project.workspace.views.some(v=>v.display?.paths?.some(p=>p.eventLabels==='utc'&&p.eventColor==='#e4fc53'&&p.eventRadius===4)));
  assert.ok(project.workspace.views.some(v=>v.display?.capturePresets?.some(p=>p.name==='Relay flyby'&&p.settings.shots.length===2)));
  assert.deepEqual(errors,[]);
}catch(e){console.error(errors);if(page)await page.screenshot({path:dir+'/heo-error.png'});throw e;}
finally{await browser?.close();await server.close();}

