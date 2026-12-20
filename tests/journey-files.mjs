// Round-trip the exact files that a user can download from Studio. These
// browser tests use blank, disposable profiles and synthetic study locations.
import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function saveDownload(page,selector,filename){
  const [data]=await Promise.all([page.waitForEvent('download'),page.locator(selector).click()]);
  const path=join(process.env.ORBITAL_TEST_OUTPUT||'.orbital-cache',filename);
  await data.saveAs(path);
  return path;
}
export async function roundTripStudy(page,name){
  const title=await page.locator('#st-scenario').textContent();
  await page.locator('#st-files').click();
  await page.locator('#st-inspect input[type=checkbox]').check();
  const file=await saveDownload(page,'#st-export',name+'-scenario.json');
  await page.locator('[data-menu=File]').click();
  await page.locator('.sd-popup').getByRole('menuitem',{name:/New \/ Open/}).click();
  const [choose]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#st-import').click()]);
  await choose.setFiles(file);
  await page.locator('#st-new').waitFor();
  assert.ok((await page.locator('#st-scenario').textContent()).includes(title));
}
