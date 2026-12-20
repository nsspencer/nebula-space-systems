// Run portable workflows on a blank Studio landing page. Only the single
// downloaded workflow crosses into each empty browser. The other files
// are reference results and are read solely by this external test harness.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';

const fixtures='output/Automation/acceptance/replay';
const out=process.env.ORBITAL_TEST_OUTPUT??fixtures;
const executablePath=[process.env.CHROME_PATH,
  process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'
].find(f=>f&&existsSync(f));
const read=async path=>JSON.parse(await readFile(path,'utf8'));
const write=(path,data)=>writeFile(path,JSON.stringify(data,null,2)+'\n');
const app=await start({port:0,offline:true,host:'127.0.0.1'});
const selected=process.argv.slice(2);
const summary=[];
async function run(key){
  // Release profiles allocate independent output folders. Only read the
  // output tree as a fixture if the authoring test has populated it.
  const inputs=process.env.ORBITAL_REPLAY_INPUT??
    (existsSync(join(out,key,'author','mission.workflow.json'))?out:fixtures);
  const reference=name=>join(inputs,key,'author',name);
  const filename=reference('mission.workflow.json');
  console.log('Replaying',filename);
  const doc=await read(filename);
  const {study,project}=await read(reference('synthetic-study.json'));
  const report=project.lab.reports.find(r=>r.id===doc.parameters.report);
  const dir=join(out,key,'workflow');
  await mkdir(dir,{recursive:true});
  const errors=[];
  const browser=await chromium.launch({executablePath});
  const page=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce',serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  const step=k=>page.locator('#of-workflow [data-'+k+']');
  const status=step('status');
  const snap=name=>page.screenshot({path:join(dir,name+'.png')});
  try{
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url());
      if(!['GET','HEAD'].includes(req.method())||url.pathname.includes('/api/studio-study')||
        (['http:','https:'].includes(url.protocol)&&url.origin!==new URL(app.url).origin)){
        errors.push(req.method()+' '+url.pathname);return route.abort();
      }
      return route.continue();
    });
    await page.route('**/api/updates',r=>r.fulfill({status:204}));
    await page.route('**/api/catalog',r=>r.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
    await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Test site',latitude:36,longitude:-81}}}));
    await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
    await page.locator('#st-workflow-start').click();
    await step('file').setInputFiles(filename);
    const expectState=async state=>{
      await page.locator('#of-workflow [data-status]:is([data-state="'+state+'"],[data-state="failed"])').waitFor({timeout:90000});
      assert.equal(await status.getAttribute('data-state'),state,await status.innerText());
    };
    await expectState('checked');
    assert.equal(await step('source').inputValue(),'empty');
    await step('run').click();
    await expectState('complete');
    await snap('complete');
    async function output(id){
      const i=doc.steps.findIndex(s=>s.id===id);
      assert.ok(i>=0);
      await step('select').selectOption('r'+i);
      const [download]=await Promise.all([page.waitForEvent('download'),step('result').click()]);
      await download.saveAs(join(dir,id+'.json'));
      const result=await read(join(dir,id+'.json'));
      assert.equal(result.ok,true);
      return result.data;
    }
    const result=await output('studyRows');
    for(const prop of ['epoch','start','end','name'])assert.equal(result.scenario[prop],project[prop]);
    assert.deepEqual(result.input.recipe,study.recipe);
    for(const [k,v] of Object.entries(doc.steps.find(s=>s.id==='policy').args.settings))assert.equal(result.compute[k],v);
    assert.equal(result.next,null);
    assert.deepEqual(result.rows,study.result.rows);
    const evidence={mission:project.name,steps:doc.steps.length,epoch:project.epoch,start:project.start,end:project.end,
      cases:result.total,selected:doc.parameters.caseIndex+1,feasible:result.rows.filter(r=>r.feasible).length,rows:{}};
    assert.equal(result.rows[0].index,doc.parameters.caseIndex);
    for(const stage of ['baseline','selected']){
      const record=await output(stage+'Rows');
      const expected=(await readFile(reference(stage+'.ndjson'),'utf8')).trim().split('\n').flatMap(line=>JSON.parse(line).rows);
      assert.equal(record.next,null);
      assert.equal(record.rows.length,expected.length);
      for(const [i,row] of record.rows.entries()){
        const utc=typeof row[0]==='string'?Date.parse(row[0]):row[0];
        assert.equal(utc,expected[i].time);
        assert.deepEqual(row.slice(1),report.channels.map(id=>expected[i][id]));
      }
      evidence.rows[stage]=record.rows.length;
    }
    await step('open').click();
    await page.locator('#of-workflow').waitFor({state:'hidden'});
    await page.locator('#st-scenario').filter({hasText:'Case '+evidence.selected}).waitFor();
    await snap('opened');
    if(key==='second'){
      const expected=(await read(reference('evidence.json'))).power;
      evidence.power={};
      await page.locator('#st-script').click();
      for(const field of ['minCharge','maxBalanceW']){
        const id='frozen-'+field;
        await page.locator('#st-list [data-key="'+id+'"]').first().waitFor({state:'attached'});
        await page.locator('#st-source').fill(JSON.stringify({version:1,commands:[],request:{id,mode:'at',time:project.epoch}}));
        await page.locator('#st-execute').click();
        const output=page.locator('#st-log').filter({hasText:id});
        await output.waitFor();
        evidence.power[field]=JSON.parse(await output.textContent())[0].value;
      }
      assert.deepEqual(evidence.power,expected);
      await snap('frozen');
    }
    assert.deepEqual(errors,[]);
    await write(join(dir,'evidence.json'),evidence);
    console.log(evidence);
    return evidence;
  }catch(e){
    console.error(key,errors,await status.textContent({timeout:1500}).catch(()=>null));
    await snap('problem');
    throw e;
  }finally{await browser.close()}
}
try{
  for(const key of ['first','second'])if(!selected.length||selected.includes(key))summary.push(await run(key));
  if(!selected.length)await write(join(out,'workflow.json'),summary);
}finally{await app.close()}
