import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parse} from 'csv-parse/sync';
import {operationInventory,inventoryArtifacts,discoverStudio} from '../validation/operation-inventory.mjs';

// The bundled copy ships with a fresh checkout. output/ is a local mirror.
const output=new URL('../examples/bundled/Automation/inventory/',import.meta.url);
const read=file=>readFileSync(new URL(file,output),'utf8');
const live=operationInventory(),current=inventoryArtifacts(live);
const entry=(group,key)=>live.rows.find(r=>r.key===key&&r.group===group);

test('inventory is current with Studio dispatch, menu, context, toolbar, worker, button and API surfaces',()=>{
  const saved=JSON.parse(read('inventory.json'));
  for(const [key,value] of Object.entries(live.surface)){
    assert.deepEqual(value,saved.surface[key],'Review changed '+key+' in validation/operation-inventory.mjs and regenerate with --write');
  }
  assert.deepEqual(saved.rows,live.rows,'Review menu paths, supported commands and workflow notes before refreshing the inventory.');
  for(const [name,data] of Object.entries(current)){
    assert.equal(read(name).replaceAll('\r\n','\n'),data.replaceAll('\r\n','\n'),'Regenerate '+name+' after reviewing coverage');
  }
});

test('every Studio action and object class is classified once, with contextual and toolbar aliases preserved',()=>{
  const {entries,kinds}=discoverStudio();
  assert.equal(live.rows.filter(r=>r.group==='menu').length,entries.length);
  assert.equal(live.rows.filter(r=>r.group==='object').length,kinds.length);
  assert.equal(new Set(live.rows.map(r=>r.group+'/'+r.key)).size,live.rows.length);
  assert.ok(entry('menu','console').paths.includes('Toolbar / script'));
  assert.ok(entry('menu','report').paths.includes('Selection / Analysis'));
  assert.ok(entry('menu','report').paths.includes('Analysis / Reports & graphs'));
  assert.ok(entry('object','route').browser.includes('kind:point'));
  assert.ok(entry('object','receiver').browser.includes('kind:device'));
  assert.ok(entry('menu','science').browser.includes('of_custom'));
  assert.ok(entry('menu','panelLayout').browser.includes('of_windows'));
  assert.equal(entry('menu','connectAI').status,'ui');
  assert.equal(entry('workflow','scienceConsent').status,'ui');
  assert.equal(entry('workflow','customAnalysis').fixture,'tests/science-studio.browser.mjs');
  for(const row of live.rows){
    assert.ok(row.scope&&row.check&&row.paths.length);
    assert.ok(Object.hasOwn(live.legend,row.status));
    if(row.group==='workflow')assert.ok(row.fixture&&entry('menu',row.parent));
    if(row.status==='direct'){
      assert.ok(row.browser.length>0);
      assert.notDeepEqual(row.browser,['replayEdit'],'Recorded settings alone do not execute a workflow.');
    }
  }
});

test('reviewable CSV round-trips and keeps unpaired desktop helpers separate from browser routes',()=>{
  const rows=parse(current['operation-matrix.csv'],{columns:true});
  assert.equal(rows.length,live.rows.length);
  for(const [i,row] of rows.entries()){
    const {key,scope,browser,scripts,check}=live.rows[i];
    assert.equal(row.key,key);
    assert.equal(row.scope,scope);
    assert.equal(row.browser,browser.join(' | '));
    assert.equal(row.scripts,scripts.join(' | '));
    assert.equal(row.check,check);
    if(!row.browser)assert.notEqual(row.status,'direct');
  }
});
