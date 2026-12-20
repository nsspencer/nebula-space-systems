// Run with node tests/scenarios.browser.mjs. No live server or user storage.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import * as satellite from 'satellite.js';
import { computeCoverage } from '../public/coverage.mjs';

const executablePath = [
  process.env.CHROME_PATH,
  process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(path => path && existsSync(path));
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage();
  // The local network app is accessible over HTTP without crypto.randomUUID.
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<title>Storage test</title>' });
    if (pathname === '/assets/astronomy.mjs') return route.fulfill({ contentType: 'text/javascript',
      path: fileURLToPath(new URL('../node_modules/astronomy-engine/esm/astronomy.js', import.meta.url)) });
    if (!/^\/[\w-]+\.mjs$/.test(pathname)) return route.abort();
    return route.fulfill({ contentType: 'text/javascript', path: fileURLToPath(new URL('../public' + pathname, import.meta.url)) });
  });
  await page.goto('http://orbital.test/');
  const { saved, copy, summaries } = await page.evaluate(async () => {
    const { createScenario, saveScenario, listScenarios } = await import('/scenarios.mjs');
    localStorage.setItem('orbital-field-observer', 'independent home');
    const project = createScenario({
      name: 'Test', targets: [{ label: 'Site', latitude: 0, longitude: 0 }],
      study: { masks: [0, 5] }, reports: [{ times: [10, 20] }],
    });
    const saving = saveScenario(project);
    project.targets[0].label = 'Edited while saving';
    project.reports[0].times[0] = 4;
    const saved = await saving;
    const copy = await saveScenario(project, { copy: true });
    await saveScenario({ ...copy, name: 'Renamed' });
    return { saved, copy, summaries: await listScenarios() };
  });
  assert.notEqual(saved.id, copy.id);
  assert.equal(saved.targets[0].label, 'Site');
  assert.equal(saved.reports[0].times[0], 10);
  assert.equal(copy.name, 'Test copy');
  assert.equal(copy.targets[0].label, 'Edited while saving');
  assert.equal(copy.reports[0].times[0], 4);
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].name, 'Renamed');
  assert.ok(summaries.every(row => !row.targets && !row.reports));
  await page.reload();
  const after = await page.evaluate(async id => {
    const { openScenario, exportScenario, importScenario, saveScenario, listScenarios } = await import('/scenarios.mjs');
    const original = await openScenario(id);
    const imported = importScenario(exportScenario(original));
    await saveScenario(imported);
    let failure;
    try { await openScenario('missing'); } catch (error) { failure = error.message; }
    return { original, imported, failure, count: (await listScenarios()).length, home: localStorage.getItem('orbital-field-observer') };
  }, saved.id);
  assert.deepEqual(after.original, saved);
  assert.notEqual(after.imported.id, saved.id);
  assert.equal(after.imported.targets.length, 0);
  assert.equal(after.count, 3);
  assert.match(after.failure, /no longer available/);
  assert.equal(after.home, 'independent home');
  console.log('IndexedDB scenario save, edit, copy, list, reopen and isolated import passed.');
  const start = Date.UTC(2026, 2, 20, 12);
  const inputs = { start, end: start + 86400000, targets: [{ latitude: 38, longitude: -77 }],
    records: [['1', 'Demo', start, 15.5, .0001, 51.6, 50, 0, 70, 0, 0, 0]] };
  const { id, rejected } = await page.evaluate(async ({ inputs, result }) => {
    const { createReport, saveReport } = await import('/reports.mjs');
    const report = await saveReport(createReport('Study', inputs, result));
    let rejected = false;
    try { await saveReport(report); } catch { rejected = true; }
    return { id: report.id, rejected };
  }, { inputs, result: computeCoverage(inputs, satellite) });
  assert.equal(rejected, true);
  await page.reload();
  const reports = await page.evaluate(async id => {
    const { getReport, listReports, saveReport, importReport, exportReport } = await import('/reports.mjs');
    const { listScenarios } = await import('/scenarios.mjs');
    const copy = await getReport(id);
    await saveReport(importReport(exportReport(copy, { includePrivate: true })));
    return { frozen: Object.isFrozen(copy.inputs.records[0]) && Object.isFrozen(copy.result.targets[0]),
      summaries: await listReports(), projectCount: (await listScenarios()).length };
  }, id);
  assert.equal(reports.projectCount, 3);
  assert.equal(reports.frozen, true);
  assert.equal(reports.summaries.length, 2);
  assert.ok(reports.summaries.every(row => !row.inputs && !row.result && row.name === 'Study'));
  console.log('IndexedDB pinned reports reject overwrite, persist independently and import as new copies.');
} finally {
  await browser.close();
}
