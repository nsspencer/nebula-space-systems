// Build a civil laboratory and service vehicle, then solve and replay a rendezvous.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {startTrace} from './release-support.mjs';

const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(p=>p&&existsSync(p));
const out=process.env.ORBITAL_TEST_OUTPUT??'output/Mission-rendezvous';
await mkdir(out,{recursive:true});
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,finishTrace,page;
const errors=[],submissions=[];
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce',serviceWorkers:'block'});
  finishTrace=await startTrace(page);
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    if(!['GET','HEAD'].includes(r.request().method())||r.request().url().includes('/api/studio-study')){
      submissions.push(r.request().method()+' '+new URL(r.request().url()).pathname);
      return r.abort();
    }
    return r.continue();
  });
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test location',latitude:37.93,longitude:-75.47}}}));
  const shot=name=>page.screenshot({path:join(out,name+'.jpg'),quality:91});
  const click=id=>page.locator('#'+id).click();
  async function fill(parent,fields){
    for(const [key,value] of Object.entries(fields))await page.locator(parent+' [name="'+key+'"]').fill(String(value));
  }
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await page.locator('#st-create').waitFor({timeout:45000});
  await fill('#st-create',{name:'Laboratory service',epoch:'2026-12-15T00:00',start:'2026-12-15T00:00',end:'2026-12-15T01:30'});
  await page.locator('#st-create [type=submit]').click();
  async function insert(vehicleName,perigeeKm,anomaly){
    await click('st-insert');await click('st-vehicle');
    await page.locator('#mission [name=sourceType]').selectOption('circular');
    await page.locator('#mission [name=propagator]').selectOption('two-body');
    await fill('#mission',{vehicleName,perigeeKm,inclination:51.6,raan:100,anomaly});
  }
  await insert('Research lab',550,.1);
  await click('vehicle-add');await page.locator('#st-edit-vehicle').waitFor();
  await insert('Inspector',540,0);
  const seq=page.locator('#vehicle-sequence'),action=name=>seq.getByRole('button',{name,exact:true}).click();
  await seq.locator('[data-sequence]').check();
  for(const [key,value] of Object.entries({kg:100,fuel:20,isp:310}))await seq.locator('[data-'+key+']').fill(String(value));
  for(const impulse of [[-25,10,10],null,null,[0,-10,-5]]){
    await seq.locator('[data-new]').selectOption(impulse?'impulse':'coast');
    await action('+ Add segment');
    if(impulse){
      for(const [i,k] of ['Radial','In-track','Cross-track'].entries())await seq.getByLabel(k,{exact:true}).fill(String(impulse[i]));
    }else await seq.getByLabel('Duration · s').fill('900');
  }
  const download=async name=>{
    const [file]=await Promise.all([page.waitForEvent('download'),action(name)]);
    return JSON.parse(await readFile(await file.path(),'utf8'));
  };
  await action('Set goals…');
  await seq.getByLabel('Reference spacecraft').selectOption({label:'Research lab'});
  await action('Rendezvous profile');
  assert.equal(await seq.locator('.target-control').count(),6);
  assert.equal(await seq.locator('.target-goal').count(),6);
  await seq.getByLabel('Profile name').fill('Research lab approach');
  await shot('profile');
  const profile=await download('Export profile');
  assert.equal(profile.name,'Research lab approach');
  assert.equal(profile.shooting.uids.length,1);
  const solve=async expected=>{
    await action('Solve goals');
    await seq.locator('.target-summary').filter({hasText:expected}).waitFor({timeout:60000});
    await seq.locator('.target-results').scrollIntoViewIfNeeded();
    return download('Export correction');
  };
  const limit=seq.locator('.target-path').getByLabel('Limit',{exact:true});
  await limit.fill('600');
  const impossible=await solve('Outside tolerance');
  assert.ok(impossible.paths[0].violation>50);
  assert.ok(await seq.getByRole('button',{name:'Apply solution'}).isDisabled());
  await shot('infeasible');
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),action('Import profile…')]);
  await chooser.setFiles({name:'profile.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(profile))});
  await seq.locator('.target-path input').first().waitFor();
  await page.waitForFunction(()=>document.querySelector('.target-path input')?.value==='120');
  const solution=await solve('All goals within tolerance');
  assert.equal(solution.run.state,'frozen');
  assert.notEqual(solution.run.revision,impossible.run.revision);
  assert.equal(JSON.parse(solution.run.inputs).reference[1],'Research lab');
  assert.deepEqual(JSON.parse(solution.run.inputs).profile,solution.profile);
  assert.equal(solution.reference.name,'Research lab');
  assert.ok(solution.paths[0].pass&&solution.continuity[0].pass&&solution.rank===12);
  const reference=JSON.parse(await readFile('validation/inputs/mission-rendezvous.json','utf8'));
  const dvError=Math.abs(solution.mass.deltaVMps-reference.deltaVMps);
  const massError=Math.abs(solution.mass.finalKg-reference.finalMassKg);
  const positionM=1000*Math.hypot(...solution.residuals.slice(0,3));
  const velocityMps=1000*Math.hypot(...solution.residuals.slice(3));
  assert.ok(dvError<.00005&&massError<.000002&&positionM<.1&&velocityMps<.00005,JSON.stringify({dvError,massError,positionM,velocityMps}));
  await shot('solution');
  await seq.locator('.target-results summary').click();
  await seq.locator('.target-results details').scrollIntoViewIfNeeded();await shot('scaling');
  await action('Apply solution');await click('vehicle-add');
  await page.locator('#st-list [data-key^="sat:"]').filter({hasText:'Inspector'}).first().dblclick();
  await page.locator('#sd-properties').getByRole('button',{name:'Mission sequence'}).click();
  await page.locator('#sd-properties').getByRole('button',{name:'Edit sequence…'}).click();
  await action('Edit goals…');
  assert.equal(await seq.getByLabel('Profile name').inputValue(),profile.name);
  const repeat=await solve('All goals within tolerance. 0 iterations');
  assert.deepEqual(repeat.residuals,solution.residuals);
  assert.deepEqual(errors,[]);assert.deepEqual(submissions,[]);
  const summary={dvError,massError,positionM,velocityMps,evaluations:solution.evaluations};
  await writeFile(join(out,'rendezvous.json'),JSON.stringify({summary,solution,impossible,errors,submissions},null,2));
  console.log('Rendezvous and independent reference passed',summary);
}catch(error){
  console.error(errors,submissions,await page?.locator('#vehicle-sequence .target-summary').allInnerTexts().catch(()=>[]));
  await finishTrace?.(error);
  throw error;
}finally{
  await finishTrace?.();
  await browser?.close();await app.close();
}
