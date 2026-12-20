import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const dir='output/Product-audit/';
const browser=await chromium.launch({executablePath:join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe')});
try{
const p=await browser.newPage({viewport:{width:1440,height:960}});
const errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.context().setOffline(true);
await p.goto(pathToFileURL(resolve(dir+'Orbital-Field-Audit.html')).href);
const count=()=>p.locator('.issue:visible').count();
assert.equal(await count(),30);
await p.screenshot({path:dir+'overview.png'});
await p.locator('.capture').first().click();await p.locator('dialog img').evaluate(i=>i.decode());
await p.keyboard.press('Escape');
await p.selectOption('#priority','P0');assert.equal(await count(),3);
await p.click('#expand');assert.equal(await p.locator('.issue[open]').count(),3);
await p.fill('#find','csv');assert.equal(await count(),2);
await p.click('#reset');assert.equal(await count(),30);
await p.selectOption('#order','size');assert.equal(await p.locator('.issue').first().getAttribute('data-size'),'S');
await p.selectOption('#area','Engineering');assert.equal(await count(),1);
await p.click('#reset');
const [csv]=await Promise.all([p.waitForEvent('download'),p.click('nav a[download]')]);
assert.deepEqual(await readFile(await csv.path()),await readFile(dir+'backlog.csv'));
for(const width of [1440,390]){
await p.setViewportSize({width,height:850});
await p.locator('nav a[href="#backlog"]').click();
await p.click('#expand');
assert.equal(await p.locator('.issue[open]').count(),30);
await p.screenshot({path:dir+'board-'+width+'.png'});
assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
await p.click('#reset');
}
assert.deepEqual(errors,[]);console.log('Passed offline desktop and mobile layout, viewer, 30 entries, priorities, sorting, filtering, export.');
}finally{await browser.close()}
