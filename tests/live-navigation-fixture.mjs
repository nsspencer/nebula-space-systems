// Stub inputs only. The app, rendering, route changes and UI remain real.
import {existsSync} from 'node:fs';
import {join} from 'node:path';
export const executablePath=[process.env.CHROME_PATH,process.env.ProgramFiles&&join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),process.env['ProgramFiles(x86)']&&join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>p&&existsSync(p));
export const launchOptions={executablePath,args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:[]};
export const desktop={width:1440,height:880};
export async function livePage(browser){
  const page=await browser.newPage({viewport:desktop,reducedMotion:'reduce',serviceWorkers:'block',locale:'en-US'});
  const elements=[['25544','ISS (ZARYA)'],['20580','HST'],['48274','TIANHE'],['46','GRAB 1'],...Array.from({length:33},(_,i)=>[String(i+50000),'Satellites '+i+' (LONG IDENTIFIER 0123456789)'])].map(([id,name],i)=>[id,name,Date.now()-3600000,15.2,.002,51.5,40,0,(10*i)%360,0,0,0,'payload','','LEO',['Test']]);
  await page.route('**/api/updates',r=>r.fulfill({status:204}));
  await page.route('**/api/catalog',r=>r.fulfill({json:{elements,objects:{},owners:{},sources:[],offline:true,version:1}}));
  await page.route('**/api/config',r=>r.fulfill({json:{observer:{label:'Observation site',latitude:33,longitude:-71}}}));
  await page.route('**/api/weather*',r=>r.fulfill({json:{status:'reference'}}));
  await page.route('**/api/lightning*',r=>r.fulfill({json:{events:[],serverTime:Date.now(),delay:0,east:[],west:[]}}));
  return page;
}
export const globeReady=page=>page.locator('.globe-mode[data-phase="orbit"]').waitFor({timeout:45000});
