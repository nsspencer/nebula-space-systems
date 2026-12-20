// Assemble a self-contained report from GUI downloads. Its calculations and
// independent receipt checks execute inside the local browser.
import {readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const root=new URL('../output/Meridian-Month/',import.meta.url),input=async name=>JSON.parse(await readFile(new URL(name+'.json',root),'utf8'));
const data={};
for(const key of ['legacy','base','regional13','chosen']){
  const bundle=data[key]={};
  for(const file of ['daily','stations','ground','products'])bundle[file]=await input(key+'-'+file);
}
for(const key of ['access','phase','stress'])data[key]=await input(key+'-trials');
const template=await readFile(new URL('./meridian-month-report.html',import.meta.url),'utf8');
const dest=new URL('Meridian-30-days.html',root);
await writeFile(dest,template.replace('__DATA__',()=>JSON.stringify(data).replaceAll('<','\\u003c')));
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage({viewport:{width:1280,height:1040}});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});
  await page.goto(dest.href);
  assert.deepEqual(errors,[]);
  const loc=s=>page.locator(s);
  console.log(await loc('#days').innerText(),await loc('#audit').innerText(),await loc('#ground').innerText());
  assert.match(await loc('#audit').innerText(),/Verified all/);
  console.log(await loc('#stress').innerText());
  await page.screenshot({path:'output/Meridian-Month/report.png'});
  for(const id of ['daily','cases']){
    const [download]=await Promise.all([page.waitForEvent('download'),loc('#'+id).click()]);
    await download.saveAs('output/Meridian-Month/'+download.suggestedFilename());
  }
  await loc('#day').press('Home');assert.match(await loc('#detail').innerText(),/Day 1 /);
  await loc('#metric').selectOption('capturePct');
  await loc('summary').click();assert.equal(await loc('#sites tbody tr').count(),22);
  await page.setViewportSize({width:390,height:850});
  assert.ok(await loc('body').evaluate(b=>b.scrollWidth<=390));
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
