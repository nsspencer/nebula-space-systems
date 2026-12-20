// Exercise a saved 60-second grid and the same 56 locations with refined timing.
import assert from 'node:assert/strict';
import {roundTripStudy} from './journey-files.mjs';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const executablePath=[
  process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',
].find(file=>file&&existsSync(file));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{if(msg.type()==='error'&&!msg.text().startsWith('Failed to load resource'))errors.push(msg.text().slice(0,300));});
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test',latitude:40,longitude:-74}}}));
  const by=s=>page.locator(s);
  const shot=name=>page.screenshot({path:'.orbital-cache/refine-'+name+'.jpg',quality:93});
  const summary=by('#st-plot .st-coverage-tools:visible span');
  const cell='37.00°, -73.00°';
  const inspect=async refined=>{
    await by('#st-plot [role=tab]').filter({hasText:'Results by location'}).click();
    if(await by('#st-plot .sd-docstatus').filter({hasText:'Out of date'}).count()){
      await by('#st-plot').getByRole('button',{name:'Refresh',exact:true}).click();
    }
    const location=by('#st-plot tbody tr').filter({hasText:cell});
    await location.waitFor();
    assert.equal(await by('#st-plot tbody tr').count(),57);
    const gap=Number((await location.locator('td').last().innerText()).replaceAll(',',''));
    assert.ok(Math.abs(gap-(refined?38279.638:43980))<.01);
    await location.locator('button').click();
    await summary.filter({hasText:refined?'7 contacts':'6 contacts'}).waitFor();
    const rows=by('#st-plot .st-site-view tbody tr');
    assert.equal(await rows.count(),refined?7:6);
    if(refined)assert.match(await rows.last().innerText(),/28\.678/);
  };
  page.setDefaultTimeout(15000);
  try{
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded',timeout:45000});
    await by('#st-create').waitFor({timeout:45000});
    const [choose]=await Promise.all([page.waitForEvent('filechooser'),by('#st-import').click()]);
    await choose.setFiles('validation/inputs/Atlantic-imaging.json');
    await summary.filter({hasText:'2.587'}).waitFor();
    await inspect(false);
    const def=by('#st-list [data-key^="coverage:"]');
    await def.click();await by('#st-edit-coverage').click();
    assert.equal(await by('#study-mode').inputValue(),'sampled');
    assert.match(await by('#study-timing-note').innerText(),/overstate the longest gap/);
    // Switching to global refinement estimates the cost without vetoing it.
    await by('#study-area').selectOption('global');
    await by('#study-refine').click();
    await by('#study-estimate').filter({hasText:'Est. memory'}).waitFor();
    assert.equal(await by('#study-mode').inputValue(),'refined');
    await by('#study-mode').selectOption('sampled');
    await by('#study-area').selectOption('polygon');
    await by('#study-refine').scrollIntoViewIfNeeded();
    await shot('editor');
    await by('#study-refine').click();
    assert.equal(await by('#study-mode').inputValue(),'refined');
    assert.equal(await by('#study-refine').isVisible(),false);
    await by('#mission-apply').click();
    await by('#st-inspect').getByRole('button',{name:'Time covered map · Atlantic coast',exact:true}).click();
    await summary.filter({hasText:'2.575'}).waitFor();
    await shot('map');
    await inspect(true);
    await by('#st-plot').getByRole('button',{name:'Expand',exact:true}).click();
    await by('#st-plot .st-site-view tbody tr').last().locator('button').first().click();
    await shot('short-pass');
    await by('#st-plot').getByRole('button',{name:'Reduce',exact:true}).click();
    await by('#st-plot [role=tab]').filter({hasText:'Time covered map'}).click();
    await roundTripStudy(page,'refined-atlantic');
    await summary.filter({hasText:'2.575'}).waitFor();
    await inspect(true);
    assert.deepEqual(errors,[]);
    console.log('56-cell grid, refined timing persisted, recovered 28.678 s pass and corrected longest gap.');
  }catch(error){
    console.error(errors,(await by('body').innerText()).slice(-900));
    await shot('failure');throw error;
  }
}finally{await browser?.close();await app.close();}
