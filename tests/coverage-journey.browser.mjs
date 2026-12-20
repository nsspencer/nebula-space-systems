// Build a project by using the visible forms. The catalog and live weather
// are unnecessary for a designed orbit and a fixed synthetic study.
import assert from 'node:assert/strict';
import {roundTripStudy} from './journey-files.mjs';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(file=>file&&existsSync(file));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,finishTrace;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  finishTrace=await startTrace(page);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{if(msg.type()==='error'&&!msg.text().startsWith('Failed to load resource'))errors.push(msg.text().slice(0,300));});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:40,longitude:-74}}}));
  const by=selector=>page.locator(selector);
  const button=(panel,name)=>by(panel).getByRole('button',{name,exact:true}).click();
  async function visibleTab(name){
    const selected=by('#st-plot [role=tab][aria-selected=true]').filter({hasText:name});
    await selected.waitFor();
    const bounds=await selected.boundingBox();
    const strip=await by('#st-plot [role=tablist]').boundingBox();
    assert.ok(bounds.x>=strip.x-1&&bounds.x+bounds.width<=strip.x+strip.width+1);
  }
  async function csv(){
    const downloaded=page.waitForEvent('download');
    await button('#st-plot','CSV');
    const file=await downloaded;
    return (await readFile(await file.path(),'utf8')).trim().split(/\r?\n/);
  }
  const shot=name=>page.screenshot({path:join(process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache','cov-flow-'+name+'.jpg'),quality:91});
  page.setDefaultTimeout(12000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded',timeout:45000});
    await by('#st-create').waitFor({timeout:45000});
    for(const [field,v] of Object.entries({name:'Atlantic imaging',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-16T00:00'}))
      await by('#st-create [name='+field+']').fill(v);
    await by('#st-create [type=submit]').click();
    await by('#st-insert').click();
    await by('#st-vehicle').click();
    await by('#mission [name=vehicleName]').fill('Albatross 1');
    await by('#mission [name=propagator]').selectOption('j2');
    await by('#vehicle-add').click();
    await by('#st-edit-vehicle').waitFor();
    await by('#st-insert').click();await by('#st-location').click();
    for(const [field,v] of Object.entries({label:'Cape May',latitude:'38.94',longitude:'-74.91'}))
      await by('#st-location-form [name='+field+']').fill(v);
    await by('#st-location-form [type=submit]').click();
    await by('#st-edit-location').waitFor();
    await by('#st-module').click();await by('#st-insert-coverage').click();
    await by('#study-name').fill('Atlantic coast');
    await by('#study-area').selectOption('polygon');
    await by('#study-polygon').fill('-81,32\n-65,32\n-65,46\n-81,46');
    await by('#study-spacing').fill('2');
    await by('#study-mask').fill('10');
    await by('#study-add-figure').click();
    assert.equal(await by('#study-mode').inputValue(),'refined');
    await by('#study-mode').selectOption('sampled');
    const palette=by('#study-figures [name=palette]').first();
    await palette.selectOption('fit');
    await shot('editor');
    await by('#mission-apply').click();
    await by('#st-output-map').waitFor();
    await shot('definition');
    const source=by('#st-list [data-key^="coverage:"]');
    await by('#st-edit-coverage').click();
    assert.equal(await palette.inputValue(),'fit');
    await by('#study-mask').fill('11');
    await by('#mission-apply').click();
    await by('#st-edit-coverage').click();
    assert.equal(await by('#study-mask').inputValue(),'11');
    assert.equal(await palette.inputValue(),'fit');
    await by('#study-mask').fill('10');
    await by('#mission-apply').click();
    for(const kind of ['map','curve','table']){
      await by('#st-output-'+kind).click();
      if(kind==='map'){
        const name=by('#st-output-form [name=name]');
        assert.match(await name.inputValue(),/^Time covered map/);
        await by('#st-output-form [name=figure]').selectOption({index:1});
        assert.match(await name.inputValue(),/^Longest gap map/);
        await by('#st-output-form [name=figure]').selectOption({index:0});
      }
      await by('#st-output-form [type=submit]').click();
      await by('#st-plot '+({map:'.st-map',curve:'.st-curve',table:'tbody td'})[kind]).first().waitFor({timeout:30000});
      await shot(kind);
      if(kind==='map'){
        const layer=by('#st-plot').getByRole('button',{name:'3D layer'});
        await layer.click();assert.equal(await layer.getAttribute('aria-pressed'),'true');
        await by('#st-plot .ef-style').click();
        const panel=by('.ef-panel');
        const select=(label,v)=>panel.getByLabel(label,{exact:true}).selectOption(v);
        const exportEarth=async mode=>{
          const next=page.waitForEvent('download');
          await button('.ef-panel','Export PNG');
          const file=await next;
          assert.ok(file.suggestedFilename().startsWith('Earth-'+mode));
          const bytes=await readFile(await file.path());
          assert.equal(bytes.toString('ascii',1,4),'PNG');
          assert.ok(bytes.length>10000);
          await file.saveAs(join(process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache','coverage-'+mode+'.png'));
        };
        await select('Palette','Ember');
        await select('Fill','smooth');
        await panel.getByLabel('Opacity').fill('85');
        await shot('styled');
        await button('.ef-panel','Expand');
        await by('.ef-key').click();
        await exportEarth('3D');
        await button('.ef-panel','Done');
        await by('#st-views').click();await by('#st-add-map').click();
        await by('#st-window [type=submit]').click();
        await by('#world-map').waitFor();
        await by('.ef-key').click();
        await button('.ef-panel','Fit layer');
        await by('.ef-key').click();
        await select('Fill','cells');await select('Color bands','5');
        await panel.getByLabel('Cell edges').check();
        await exportEarth('2D');
        await button('.ef-panel','Done');
        await button('#st-plot','Restore');
        await layer.click();assert.equal(await layer.getAttribute('aria-pressed'),'false');
        await button('#st-plot','Histogram');
        await by('.st-coverage-tools span').filter({hasText:'56 / 56 valid grid cells'}).waitFor();
        await shot('histogram');
        await button('#st-plot','Export…');
        await by('#studio-export [name=format]').selectOption('svg');
        const vector=page.waitForEvent('download');
        await by('#se-download').click();
        assert.match(await readFile(await (await vector).path(),'utf8'),/Bin bounds/);
        await by('#se-close').click();
        const bins=await csv();
        assert.match(bins[0],/Area %/);
        assert.equal(bins.slice(1).reduce((total,bin)=>total+Number(bin.split(',')[5]),0),56);
        assert.ok(Math.abs(bins.slice(1).reduce((total,bin)=>total+Number(bin.split(',')[6]),0)-100)<1e-6);
        await button('#st-plot','← Map');
        await by('#st-plot .st-map').click();
        await shot('site');
        await button('#st-plot','Contacts');
        await by('.st-site-view td button').first().click();
        await by('.st-site-view tr[aria-current=true]').waitFor();
        await shot('contacts');
        const contacts=await csv();
        assert.match(contacts[0],/Entry UTC,Exit UTC/);
        assert.ok(contacts.length>1);
        assert.match(await by('#st-plot .st-coverage-tools:visible span').innerText(),/60 s samples/);
        await button('#st-plot','← Map');
      }
      if(kind==='curve'){
        await button('#st-plot','2D / 3D layer');
        assert.equal(await by('.ef-key:visible').count(),1);
        await by('.ef-key:visible').click();
        assert.equal(await by('.ef-panel [aria-label="Fill"] option[value=smooth]').count(),0);
        await button('.ef-panel','Done');
      }
      if(kind==='table'){
        await by('#st-plot [aria-label="Earth layer metric"]').selectOption({index:1});
        assert.equal(await by('.ef-key:visible').count(),2);
        await by('#st-plot .ef-style').click();
        await by('.ef-panel [aria-label="Fill"]').selectOption('points');
        await by('.ef-panel [aria-label="Point size"]').fill('12');
        await by('.ef-list button[title="Bring to front"]:enabled').first().click();
        await button('.ef-panel','Done');
        await button('#st-plot','2D / 3D layer');
        await button('#st-plot','Compare stages');
        await by('.st-chain .ef-stage').first().click();
        await by('.ef-panel:visible').waitFor();
        await button('.ef-panel','Done');
        assert.equal(await by('.ef-key:visible').count(),2);
        await button('#st-plot','Longest gap s');
        await button('#st-plot','Longest gap s ↑');
        const values=await by('#st-plot tbody tr td:last-child').allTextContents();
        const numbers=values.map(s=>Number(s.replaceAll(',','')));
        assert.equal(numbers.length,57);
        assert.ok(numbers.every((v,i)=>!i||numbers[i-1]>=v));
        const sorted=await csv();
        assert.equal(sorted.length,58);
        assert.ok(sorted.slice(1).every((line,i)=>Math.abs(numbers[i]-Number(line.split(',').at(-1)))<.001));
        await by('#st-plot input[type=search]').fill('may');
        assert.equal(await by('#st-plot tbody tr').count(),1);
        await button('#st-plot','Cape May');
        await by('#st-plot .st-site-view td button').first().waitFor();
        assert.match(await by('#st-plot .st-coverage-tools:visible span').innerText(),/Cape May .*refined/);
        await shot('target');
        await button('#st-plot','← Locations');
        await by('#st-plot input[type=search]').fill('');
        await by('#st-plot select[aria-label="Location type"]').selectOption('targets');
        assert.equal(await by('#st-plot tbody tr').count(),1);
        const rows=await csv();
        assert.equal(rows.length,2);
        assert.match(rows[1],/Cape May/);
        await button('#st-inspect','＋ Longest gap map');
        assert.match(await by('#st-output-form [name=name]').inputValue(),/^Longest gap map/);
        await by('#st-output-form [type=submit]').click();
        await by('#st-plot .st-map').waitFor();
        await button('#st-plot','Expand');
        await visibleTab(/^Longest gap map/);
        await shot('gap');
        await button('#st-inspect','Time covered map · Atlantic coast');
        await visibleTab(/^Time covered map/);
        await button('#st-inspect','Longest gap map · Atlantic coast');
        await visibleTab(/^Longest gap map/);
        await page.setViewportSize({width:390,height:844});
        // Mobile layouts fold the inspector and preserve the active plot.
        await by('#st-inspect').waitFor({state:'hidden'});
        await by('#st-plot .st-map:visible').waitFor();
        await button('#st-plot','Expand');
        await visibleTab(/^Longest gap map/);
        await shot('map-phone');
        const overflow=await by('#st-plot .st-coverage-tools:visible').evaluate(n=>n.scrollWidth-n.clientWidth);
        assert.equal(overflow,0);
        await by('#st-plot .st-coverage-tools:visible select[aria-label="Inspect extreme locations"]').selectOption('highest');
        assert.match(await by('#st-plot .st-coverage-tools:visible span').innerText(),/44,160 s/);
        assert.ok(await by('#st-plot').getByRole('button',{name:'Contacts',exact:true}).isEnabled());
        await page.setViewportSize({width:1366,height:768});
        await by('#st-plot .st-map').click();
        await button('#st-plot','Point history');
        await by('#sd-reports .sd-info h3').filter({hasText:'snapshot'}).waitFor();
        await button('#sd-reports','Quick plot');
        await by('#st-plot .sd-chart').waitFor();
        await shot('history');
        const tab=by('#st-plot [role=tab][aria-selected=true]');
        const original=await tab.innerText();
        await button('#st-plot','Table');
        assert.equal(await tab.textContent(),original+' · Table');
        assert.equal(await tab.evaluate(n=>n.scrollWidth-n.clientWidth),0);
        await shot('history-table');
        await button('#st-plot','Plot');
        assert.equal(await tab.innerText(),original);
        await by('#st-plot [role=tab]').filter({hasText:/^Time covered map/}).click();
        await by('#st-plot .st-map').waitFor();
        await roundTripStudy(page,'coverage');
        await by('#st-plot .st-map').waitFor({timeout:30000});
        assert.equal(await by('#st-plot [role=tab]').count(),5);
        break;
      }
      await source.click();
    }
    console.log('New J2 orbit, station, polygon, figures, style round-trip, maps, histogram, contacts, time series, sorted table, CSV exports, phone layout, history and report tabs passed.');
    assert.deepEqual(errors,[]);
  }catch(error){
    console.error(errors,(await by('body').innerText({timeout:3000}).catch(()=>'')).slice(-850));
    await shot('failure').catch(()=>{});throw error;
  }
}catch(e){await finishTrace?.(e);throw e;}
finally{await finishTrace?.();await browser?.close();await app.close();}
