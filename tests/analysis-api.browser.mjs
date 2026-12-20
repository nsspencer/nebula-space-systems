// Local, offline application exercised through two isolated browser contexts.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {start} from '../server.mjs';
import {createScenario,importScenario,exportScenario,readOrbitFile} from '../analysis.mjs';
const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(path=>path&&existsSync(path));
const {scenario}=JSON.parse(await readFile(new URL('../examples/tidewatch-study.json',import.meta.url)));
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser,page;
const errors=[];
const by=s=>page.locator(s),button=(s,name)=>by(s).getByRole('button',{name,exact:true}).click();
const item=id=>by('#st-list [data-key="'+id+'"]').first();
async function open(text){
  page=await browser.newPage({viewport:{width:1550,height:940},reducedMotion:'reduce'});
  page.setDefaultTimeout(30000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/updates',route=>route.fulfill({status:204}));
  await page.route('**/api/catalog',route=>route.fulfill({json:{elements:[],objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',route=>route.fulfill({json:{observer:{label:'Home',latitude:38,longitude:-77}}}));
  await page.goto(app.url+'/?mode=analysis',{waitUntil:'domcontentloaded'});
  await by('#st-create').waitFor({timeout:60000});
  const [choose]=await Promise.all([page.waitForEvent('filechooser'),by('#st-import').click()]);
  await choose.setFiles({name:'study.json',mimeType:'application/json',buffer:Buffer.from(text)});
  await by('#st-files').waitFor({timeout:60000});
}
async function consoleTab(){
  await by('[data-menu="Utilities"]').click();
  await by('.sd-popup').getByRole('menuitem',{name:/Script console/}).click();
  await by('#st-source').waitFor();
}
const waitLog=hasText=>by('#st-log').filter({hasText}).waitFor();
const execute=()=>by('#st-execute').click();
async function download(action){
  const [d]=await Promise.all([page.waitForEvent('download',{timeout:90000}),action()]);
  return readFile(await d.path(),'utf8');
}
try{
  browser=await chromium.launch({executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]});
  await open(exportScenario(createScenario(scenario),{includePrivate:true}));
  await consoleTab();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),button('#st-inspect','Load script')]);
  await chooser.setFiles('examples/tidewatch-commands.json');
  await page.waitForFunction(()=>document.querySelector('#st-source').value.includes('coastal-cameras'));
  await execute();await waitLog('coastal-cameras');
  await item('sat:3496317369').waitFor();
  await by('#st-object-example').click();
  const {request}=JSON.parse(await by('#st-source').inputValue());
  await execute();await waitLog(/"value": 54/);
  await item(request.id).dblclick();
  await button('#sd-properties','External provider');
  await by('#sd-properties [name="revision"]').fill('2');
  await by('#sd-properties [name="formula"]').fill('0.5 * power');
  await button('#sd-properties','OK');
  await by('#sd-properties').waitFor({state:'hidden'});
  await item('sat:3496317367').click();await consoleTab();
  await by('#st-inspect summary').filter({hasText:'Orbit export'}).click();
  await by('#st-inspect [name=designator]').fill('2026-999A');
  await by('#st-inspect [name=cadence]').fill('600');
  const oem=await download(()=>button('#st-inspect','Export OEM'));
  assert.equal(readOrbitFile(oem)[0].rows.length,289);
  await by('#st-files').click();await by('#st-inspect input[type=checkbox]').check();
  const text=await download(()=>by('#st-export').click());
  const saved=importScenario(text);
  assert.equal(saved.records.length,3);
  assert.equal(saved.coverageDefinitions.length,1);
  assert.equal(saved.lab.nodes.find(n=>n.id===request.id).external.revision,'2');
  await page.close();
  await open(text);await consoleTab();
  await by('#st-source').fill(JSON.stringify({version:1,commands:[{action:'describe',id:request.id}],request}));
  await execute();await waitLog(/"value": 30/);
  assert.match(await by('#st-log').innerText(),/"revision": "2"/);
  assert.deepEqual(errors,[]);
  console.log('GUI passed · empty Tidewatch scenario, object command file, provider insertion, revision and expression edit, worker OEM, private export, fresh import and re-evaluation');
}catch(error){
  if(page&&!page.isClosed())console.error(errors,await by('body').innerText().then(t=>t.slice(-2000)));
  throw error;
}finally{await browser?.close();await app.close();}
