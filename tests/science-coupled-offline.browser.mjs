// Prerequisite: run science-coupled.browser.mjs with local MCP.
import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {disconnected} from './science-disconnected-fixture.mjs';
guardGraphics(import.meta.url);

await disconnected('coupled',async({open,editor,stage,click,input,consent,status,files})=>{
  await open('clock','trimStudy','output/agent-platform/Thermal-clock-compensation.ofp');
  await editor.getByText(/4 feasible cases.*Best objective.*17\.387.*trim.*3/).waitFor();
  await click('Definition');
  const summary=editor.locator('summary').filter({hasText:'Trade & uncertainty studies'});
  if(await summary.locator('..').getAttribute('open')===null)await summary.click();
  await click('Design study');
  const limit=input('Constraint 1 upper bound');
  assert.equal(Number(await limit.inputValue()),.41);
  await limit.fill('0.64');await limit.press('Tab');
  await stage('re-evaluate with 0.64 W');
  await click('Save & run study');
  await status('Retained');
  await editor.getByText(/6 feasible cases.*Best objective 0 at.*trim.*5/).waitFor();
  assert.equal(await consent.count(),0);
  assert.equal(files(),0);
  console.log('Fresh offline profile. 6 feasible, trim 5, 0 m, no Python requests.');
});
