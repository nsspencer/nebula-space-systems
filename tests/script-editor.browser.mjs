import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {runSession} from './estimation-session.mjs';

const epoch='2024-04-14T00:00',end='2024-04-14T00:30';
const options={epoch,end,commands:[],openEstimation:false,area:'Script-editor'};
let recording;
const consoleTools=page=>({
  btn:title=>page.locator('#st-inspect').getByRole('button',{name:title,exact:true}),
  status:page.locator('.se-status'),
  input:page.locator('#st-source'),
  log:page.locator('#st-log'),
  pick:()=>page.locator('#st-list [data-key^="point:"]').first(),
  run:()=>page.locator('#st-execute').click(),
  is:async pattern=>page.locator('.se-status').filter({hasText:pattern}).waitFor(),
  open:()=>page.locator('#st-script').click()
});

await runSession({...options,name:'Recording'},async({page,snap,folder})=>{
  const {btn,input,open,pick}=consoleTools(page);
  await open();
  await btn('Record').click();
  await page.locator('#st-script[data-recording]').waitFor();
  await page.locator('#st-insert').click();await page.locator('#st-location').click();
  const form=page.locator('#st-location-form');
  for(const [k,v] of Object.entries({label:'Ridge Observatory',latitude:44.35,longitude:21.6}))
    await form.locator('[name='+k+']').fill(String(v));
  await form.locator('[type=submit]').click();
  await pick().waitFor();
  await page.locator('#st-edit-location').click();
  await form.locator('[name=latitude]').fill('46.5');
  await form.locator('[type=submit]').click();
  await page.locator('#st-edit-location').waitFor();
  await open();
  await btn('End').click();
  const prior=JSON.stringify({version:1,commands:[{action:'list'}]});
  await input.fill(prior);
  await btn('Use edits').click();
  await btn('Previous script').click();
  assert.equal(await input.inputValue(),prior);
  await btn('Append edits').click();
  assert.equal(JSON.parse(await input.inputValue()).commands.length,3);
  await btn('Previous script').click();
  recording=JSON.parse(await input.inputValue());
  assert.equal(recording.commands.length,2);
  assert.equal(recording.commands[1].changes.find(c=>c.scope==='targets').after.latitude,46.5);
  await writeFile(join(folder,'recording.json'),JSON.stringify(recording,null,2));
  await btn('Expand').click();
  await snap('recording.png');
  await btn('Discard').click();
});

await runSession({...options,name:'Replay'},async({page,snap,folder})=>{
  const {btn,input,open,run,pick,is,log}=consoleTools(page);
  await open();
  await input.fill(JSON.stringify(recording,null,2));
  await btn('Check').click();
  await is(/Ready/);
  assert.equal(await pick().count(),0);
  await run();
  await pick().waitFor();
  const output=JSON.parse(await log.innerText());
  assert.equal(output.length,2);
  const id='point:'+recording.commands[1].changes.find(c=>c.scope==='targets').id;
  await input.fill(JSON.stringify({version:1,commands:[{action:'describe',id}]}));
  await run();
  await log.filter({hasText:/46\.5/}).waitFor();
  await input.fill(JSON.stringify(recording));
  await btn('Check').click();
  await is(/Conflict on targets/);
  await input.fill(JSON.stringify({version:1,commands:[{action:'inspec'}]}));
  await input.focus();
  await input.press('Control+End');
  for(let i=0;i<4;i++)await input.press('ArrowLeft');
  await input.press('Control+Space');
  await page.locator('.se-complete [role=option]').first().waitFor();
  await input.press('Enter');
  assert.equal(JSON.parse(await input.inputValue()).commands[0].action,'inspect');
  await btn('Check').click();
  await is(/id/i);
  await input.fill('');
  await page.locator('.se-library summary').click();
  await btn('Function example').click();
  const fn=JSON.parse(await input.inputValue());
  fn.args.lat=34.5;
  await input.fill(JSON.stringify(fn,null,2));
  await btn('Expand').click();
  await btn('Step').click();
  await is(/Step 1 .*Next/);
  assert.equal(await page.locator('[data-key="point:example-ridge"]').count(),0);
  await btn('Next').click();
  await is(/Ready/);
  assert.match(await log.innerText(),/34\.5/);
  assert.ok(await log.evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));
  await snap('debug.png');
  await btn('Reset').click();
  await page.locator('.se-library summary').click();
  await btn('Expand calls').click();
  const expanded=JSON.parse(await input.inputValue());
  assert.equal(expanded.commands[0].spec.latitude,34.5);
  assert.equal(expanded.functions,undefined);
  await input.fill(JSON.stringify(fn,null,2));
  await page.setViewportSize({width:390,height:844});
  await page.keyboard.press('Control+k');
  const term=page.locator('#sd-palette [name=term]');
  await term.fill('Script console');await term.press('Enter');
  await input.waitFor({state:'visible'});
  await btn('Expand').click();
  assert.ok(await page.locator('#st-inspect').evaluate(e=>e.clientWidth>300&&e.scrollWidth<=e.clientWidth+1));
  await snap('mobile.png');
  await page.setViewportSize({width:1440,height:960});
  await run();
  await page.locator('[data-key="point:example-ridge"]').first().waitFor();
  await log.filter({hasText:/34\.5/}).waitFor();
  const result=JSON.parse(await log.innerText());
  await writeFile(join(folder,'result.json'),JSON.stringify({recording,output,fn,expanded,result},null,2));
  console.log('Recorded two GUI edits, replayed offline, checked conflicts, completion, functions, stepping and small viewport.');
});
