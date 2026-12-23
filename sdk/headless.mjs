// A stdio MCP process with a private, disposable copy of static Studio.
// Only this specific process's CLI grants authorize access to its empty project.
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PassThrough} from 'node:stream';
import {parseArgs} from 'node:util';
import {chromium} from 'playwright-core';
import {startBridge} from '../bridge.mjs';
import {preview} from '../hosting/preview.mjs';
import {checkStatic,allowedRequest} from './preflight.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const guarded=process.platform==='win32' && process.env.ORBITAL_GUARDED_TEST==='sdk-headless';

export function permissions(value='read'){
  const grants=new Set(value.split(','));
  if(!grants.has('read')||[...grants].some(g=>!['read','write','run','export'].includes(g)))
    throw Error('Choose comma-separated grants including read and optionally write,run,export.');
  return grants;
}

function chrome(){
  return [process.env.CHROME_PATH,
    process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
    process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/chromium','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].find(p=>p&&existsSync(p));
}

async function serve(grants){
  const dir=await checkStatic(root);
  const server=await preview(0,dir);
  const input=new PassThrough();
  let browser,bridge,closing=false,stage='browser startup',missing;
  async function close(code=0){
    if(closing)return;
    closing=true;
    process.exitCode=code;
    process.stdin.unpipe(input);
    process.stdin.pause();
    bridge?.close();
    await browser?.close().catch(()=>{});
    await server.close();
  }
  const fail=()=>void close(1);
  try{
    bridge=await startBridge({port:0,origin:server.url,input});
    const {port,code}=bridge.pairing();
    browser=await chromium.launch({headless:true,executablePath:chrome(),args:[
      '--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
    ]});
    stage='Studio startup';
    const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,
      viewport:{width:880,height:600},reducedMotion:'reduce'});
    await context.route('**/*',async route=>{
      const req=route.request();
      return allowedRequest(req.url(),req.method(),server.url,port) ? route.continue() : route.abort();
    });
    await context.routeWebSocket('**/*',ws=>ws.close());
    const page=await context.newPage();
    page.on('response',res=>{
      const {origin,pathname}=new URL(res.url());
      if(origin===server.url&&res.status()===404&&/^\/[a-z0-9-]+\.mjs$/.test(pathname))missing??=pathname;
    });
    page.setDefaultTimeout(20000);
    await page.goto(server.url+'/?mode=analysis&tool=agent&earthMemory=compact',{waitUntil:'domcontentloaded'});
    const panel=page.locator('#of-pair');
    await panel.waitFor();
    stage='Studio pairing';
    if(await panel.locator('[name=provider]').count()){
      await panel.locator('[name=provider]').selectOption('bridge');
      await panel.locator('[name=collaboration]').selectOption('independent');
    }
    await panel.locator('[name=source]').selectOption('empty');
    await panel.locator('[name=keep]').setChecked(false);
    await panel.locator('[name=port]').fill(String(port));
    await panel.locator('[name=code]').fill(code);
    for(const name of ['write','run','export'])
      await panel.locator('[name='+name+']').setChecked(grants.has(name));
    await panel.getByRole('button',{name:'Connect locally'}).click();
    await page.locator('#of-connected').waitFor();
    const paired=bridge.pairing();
    if(!paired.paired)throw Error('Unexpected pairing failure.');
    if(paired.schemaDrift){
      stage='schema compatibility check (rebuild with npm run build:static)';
      throw Error('Outdated tool schemas.');
    }
    browser.once('disconnected',fail);
    page.once('close',fail);
    page.once('crash',fail);
    process.once('SIGTERM',()=>void close());
    process.once('SIGINT',()=>void close());
    process.stdout.once('error',fail);
    process.stdin.once('error',fail);
    process.stdin.once('end',()=>void close());
    process.stdin.pipe(input);
  } catch(error){
    await close(1);
    // Playwright exceptions may contain values typed into input fields.
    throw Error('Headless initialization failed at '+stage+(missing?' (missing '+missing+')':'')+
      '. Check CHROME_PATH, the static build and the loopback connection.',{cause:error});
  }
}

if(import.meta.main){
  try{
    const {values}=parseArgs({options:{grants:{type:'string'}}});
    const grants=permissions(guarded?process.env.NEBULA_SDK_GRANTS:values.grants);
    if(process.platform==='win32'&&!guarded){
      const child=spawnSync('python',['-B',join(root,'validation','guarded_graphics.py'),'sdk-headless'],
        {stdio:'inherit',windowsHide:true,env:{...process.env,NEBULA_SDK_GRANTS:[...grants].join(',')}});
      if(child.error)throw child.error;
      process.exitCode=child.status??1;
    }else await serve(grants);
  }catch(e){console.error(e.message);process.exitCode=1}
}
