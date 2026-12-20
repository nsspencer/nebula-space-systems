import assert from 'node:assert/strict';
// Exercise the window-to-catalog route. No direct scenario or page state injection.
export async function inspectStudy(panel,quantity,count=1){
  await panel.getByRole('button',{name:'Browse outputs',exact:true}).click();
  const q=panel.page().locator('#sd-explore');
  assert.equal(await q.locator('[name=providerScope]').inputValue(),'studies');
  const revision=await q.locator('[name=studyRevision]').inputValue();
  assert.match(revision,/^[a-f0-9]{16}$/);
  await q.locator('[name=fields]').fill(quantity);
  const picker=q.locator('[name=field]');
  assert.ok(await picker.locator('option').count()>=count,'Missing study quantity '+quantity);
  assert.ok((await picker.inputValue()).startsWith('study:'+revision+':'));
  await q.getByRole('button',{name:'Set Y',exact:true}).click();
  await q.getByRole('button',{name:'Run',exact:true}).click();
  await q.locator('.qe-preview svg,.sd-notice.sd-warning').first().waitFor({timeout:45000});
  const outcome=await q.locator('.sd-notice').innerText();
  assert.match(outcome,/valid samples/,outcome);
  assert.ok(!/^0 valid/.test(outcome),outcome);
  await q.getByRole('button',{name:'Close Quantity explorer'}).click();
  return revision;
}
