// Black-box acceptance through visible Studio controls. Only public user files
// are loaded, via the same input controls a human analyst would use.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {runSession} from './estimation-session.mjs';
import * as relay from '../output/Automation/acceptance/second/mission.mjs';
import {reference} from '../output/Automation/acceptance/second/physics.mjs';

const artifacts='output/Automation/acceptance';
const out=process.env.ORBITAL_TEST_OUTPUT??join(artifacts,'replay');
const json=async(...paths)=>JSON.parse(await readFile(join(...paths),'utf8'));
const put=(p,v)=>writeFile(p,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n');
const load=(name,filename)=>json(artifacts,name,filename);
const utc=time=>new Date(time).toISOString().slice(0,16);
const file=(name,data)=>({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
const version=commands=>({version:1,commands});
const component=(id,op,refs)=>({action:'insert',kind:'component',id,spec:{name:id,op,refs}});
const optical=await load('first','optics.extension.json');
const first={
  key:'first',name:'Pelagic bloom survey',epoch:utc(optical.from),end:utc(optical.until),
  sites:[['Bloom cell 17',-21.2,107.45]],vehicles:[
    {vehicleName:'Fjord Alpha',perigeeKm:565,raan:291.3,anomaly:244.8,inclination:98},
    {vehicleName:'Fjord Beta',perigeeKm:635,raan:303,anomaly:261,inclination:98}
  ],extension:optical,bindings:{slantA:'range0',slantB:'range1'},
  geometry:([from],sats)=>sats.flatMap((to,i)=>[component('range'+i,'range',{from,to}),component('el'+i,'elevation',{from,to})]),
  setup:[component('anyEye','or',{a:'image0',b:'image1'}),component('useful','flag',{source:'anyEye'})],
  report:{action:'insert',kind:'report',id:'survey',spec:{name:'Image opportunity screen',channels:['range0','el0','width0','range1','el1','width1','useful'],stepSeconds:10}},
  recipe:([,node])=>({method:'grid',seed:1218,stepSeconds:10,eventStep:10,
    dimensions:[{node,key:'raan',values:[303,306,309,312,315,318,321,324]},{node,key:'anomaly',values:[261,271,281,291,301,311,321,331]}],
    metrics:[{node:'anyEye',stat:'duration',direction:'max'},{node:'width1',stat:'min',relation:'lte',threshold:8.5}]}),
  csv:'grid.csv',expectedCase:29,expectedRows:1441,
  baseline:(await load('first','baseline.json')).rows,
  selected:(await load('first','selected.json')).rows,
};
const second={
  key:'second',name:relay.first.name,epoch:utc(relay.S),end:utc(relay.E),
  sites:[['Coral',-18,-30],['Quartz',34,35]],vehicles:[
    {vehicleName:'Borealis 1',semiMajorAxisKm:42164.17,eccentricity:0,inclination:9,raan:0,anomaly:155}],
  extension:relay.extension,bindings:relay.bindings,
  geometry:([sw,ne],[to])=>[
    component('rsw','range',{from:sw,to}),component('rne','range',{from:ne,to}),
    component('esw','elevation',{from:sw,to}),component('ene','elevation',{from:ne,to}),
    component('lon','longitude',{satellite:to}),
    {action:'configureStudy',domain:'spacecraft-systems',source:'relaybus',spec:{name:'Borealis demonstrator',refs:{satellite:to},params:{baseW:45,spanS:1800,sampleS:60}}}
  ],
  setup:[],report:relay.report,
  recipe:([node])=>({...relay.recipe,dimensions:relay.recipe.dimensions.map(d=>({...d,node}))}),
  csv:'trade.csv',expectedCase:4,expectedRows:97,baseline:reference(9,155),selected:reference(0,176)
};
const textRows=str=>str.trim().split(/\r?\n/).map(row=>row.split(',').map(s=>s.replace(/^"|"$/g,'')));
const comparison=textRows(await readFile(join(artifacts,'second','comparison.csv'),'utf8')).slice(1);
const compare=(a,b,tol,tag)=>{
  assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tol,tag+' · '+a+' vs '+b+' ± '+tol);
  return Math.abs(a-b);
};
function checkReport(mission,stage,rows){
  const expected=mission[stage],names=mission.report.spec.channels;
  const max={};
  assert.equal(rows.length,mission.expectedRows);
  assert.equal(expected.length,rows.length);
  for(const [i,row] of rows.entries()){
    const t=expected[i][0];
    assert.equal(row.time,typeof t==='string'?Date.parse(t):t);
    for(const [j,key] of names.entries()){
      const v=expected[i][j+1];
      const tol=mission===first?1e-9+1e-10*Math.abs(v):key==='flight'?1e-5:key.startsWith('r')?.002:.00005;
      max[key]=Math.max(max[key]??0,compare(row[key],v,tol,stage+' '+i+' '+key));
    }
    if(mission===first){
      assert.equal(row.useful,Number(row.width0<=8.5||row.width1<=8.5));
      for(const sat of [0,1])compare(row['width'+sat],row['range'+sat]*.01,1e-9,'pixel proxy');
    }else{
      const cols=comparison[i];
      assert.equal(row.time,+cols[0]);
      compare(row.flight,+cols[stage==='baseline'?1:2],1e-9,'delay vs MCP');
      compare(row.flight,(row.rsw+row.rne)/299.792458,1e-9,'vacuum delay');
      if(stage==='selected')for(const [name,k] of [['esw',4],['ene',5]])compare(row[name],+cols[k],1e-9,name);
    }
  }
  return {rows:rows.length,max};
}
function checkTrade(mission,generated,external){
  const [head,...rows]=textRows(generated),[ref,...expected]=textRows(external);
  // The first acceptance CSVs predate the explicit machine ID column.
  if(head.at(-1)==='API index'&&ref.at(-1)!=='API index'){
    ref.push('API index');
    for(const row of expected)row.push(String(Number(row[0])-1));
  }
  assert.equal(rows.length,64);assert.equal(expected.length,64);assert.deepEqual(head,ref);
  let max=0;
  for(const [i,row] of rows.entries()){
    const compareTo=expected[i];
    assert.equal(row.length,head.length);
    for(let j=0;j<head.length;j++){
      const a=row[j],b=compareTo[j];
      if(a===b)continue;
      assert.ok(j>=12&&a&&b,head[j]+' mismatch '+a+' != '+b);
      const tol=mission===first?1e-9+1e-10*Math.abs(+b):1e-9;
      max=Math.max(max,compare(+a,+b,tol,'trade '+i+' '+head[j]));
    }
  }
  assert.equal(+rows[0][0],mission.expectedCase);
  return {cases:rows.length,feasible:rows.filter(r=>r[6]==='true').length,winner:+rows[0][0],max};
}

async function exercise(m,replay){
  const directory=join(out,m.key),session=join(directory,replay?'replayed':'author');
  process.env.ORBITAL_TEST_OUTPUT=session;
  await mkdir(session,{recursive:true});
  const evidence={name:m.name,epoch:m.epoch,end:m.end,replay};
  const save=(name,v)=>put(join(session,name),v);
  await runSession({...m,commands:[],openEstimation:false},async({page,snap,menu})=>{
    page.setDefaultTimeout(8400);
    const loc=selector=>page.locator(selector);
    const button=(host,name)=>loc(host).getByRole('button',{name,exact:true});
    const script=name=>button('#st-inspect',name);
    const click=id=>loc('#'+id).click();
    const fields=async(host,obj)=>{
      for(const [k,v] of Object.entries(obj)){
        const field=loc(host+' [name="'+k+'"]');
        if(typeof v==='object')await field.selectOption(v.value);
        else await field.fill(String(v));
      }
    };
    const treeID=async name=>{
      const entry=button('#st-list',name).first();
      await entry.waitFor({state:'attached'});
      return entry.getAttribute('data-key');
    };
    const readSource=async()=>JSON.parse(await loc('#st-source').inputValue());
    const loadSource=async doc=>loc('#st-source').fill(JSON.stringify(doc,null,2));
    const execute=async doc=>{
      if(doc)await loadSource(doc);
      const before=await loc('#st-log').elementHandle();
      await click('st-execute');
      await loc('#st-status.error').or(loc('#st-log').filter({hasText:/^\[\s*\{/})).waitFor({state:'attached'});
      await page.waitForFunction(n=>!n.isConnected||document.querySelector('#st-status.error'),before);
      assert.equal(await loc('#st-status.error').count(),0,await loc('#st-status').textContent());
      assert.ok(JSON.parse(await loc('#st-log').textContent()).length>0);
    };
    const exportFile=async (control,name)=>{
      const [result]=await Promise.all([page.waitForEvent('download'),control.click()]);
      const text=(await readFile(await result.path(),'utf8')).replace(/^\uFEFF/,'');
      await save(name,text);
      return text;
    };
    const close=async id=>loc('#sd-'+id+' .sd-head [aria-label^="Close"]').click();
    const report=async stage=>{
      const host='#sd-designer';
      await menu('Analysis',/Report Designer/);
      await loc(host+' [name=source0]').selectOption(m.report.id);
      await button(host,'Run design').click();
      await loc(host+' tbody tr').first().waitFor();
      const pages=await exportFile(button(host,'JSONL'),stage+'.ndjson');
      const rows=pages.trim().split('\n').flatMap(line=>JSON.parse(line).rows);
      evidence[stage]=checkReport(m,stage,rows);
      if(stage==='selected'){
        if(m.expectedRows>250){
          const pageSize=loc(host+' [name=page]');
          await pageSize.fill(String(m.expectedRows));
          await pageSize.press('Tab');
          await loc(host+' .rd-page').getByText('1–'+m.expectedRows+' / '+m.expectedRows,{exact:true}).waitFor();
        }
        await button(host,'Graph').click();
        await loc(host+' canvas').first().waitFor();
        const layout=async()=>{
          await loc(host+' .sd-axis').waitFor();
          const result=await loc(host+' .rd-graph').evaluate(el=>{
            const axis=el.querySelector('.sd-axis').getBoundingClientRect();
            const bottom=Math.min(innerHeight,el.closest('.rd').getBoundingClientRect().bottom,el.getBoundingClientRect().bottom);
            const lanes=el.querySelectorAll('.sd-legend span').length;
            return {lanes,pxPerLane:(el.querySelector('.sd-field').clientHeight-22)/lanes,clipped:Math.max(0,axis.bottom-bottom)};
          });
          assert.ok(result.pxPerLane>=50&&result.clipped<1,JSON.stringify(result));
          return result;
        };
        await snap('graph.png');
        evidence.graph=await layout();
        assert.equal(evidence.graph.lanes,m.report.spec.channels.length,'all channels fit at desktop width');
        if(m===first&&!replay){
          await button(host,'Edit design').click();
          await button(host,'Run design').waitFor();
          await button(host,'Expand graph').click();
          await page.setViewportSize({width:390,height:840});
          const pager=loc(host+' .sd-report-pager');
          await pager.waitFor();
          await snap('narrow-graph.png');
          evidence.narrow=await layout();
          const choices=pager.locator('select');
          assert.equal(await choices.inputValue(),'0');
          await pager.getByRole('button',{name:'Next plot channels'}).click();
          assert.equal(await choices.inputValue(),String(evidence.narrow.lanes));
          await page.setViewportSize({width:1440,height:960});
          await pager.waitFor({state:'detached'});
          assert.deepEqual(await layout(),evidence.graph);
        }
      }
      await close('designer');
      console.log(m.key,stage,rows.length);
    };
    let recipe;
    try{
      await click('st-script');
      if(!replay){
        await script('Record').click();
        await loc('#st-script[data-recording]').waitFor();
        const sites=[],vehicles=[];
        for(const [label,latitude,longitude] of m.sites){
          await click('st-insert');await click('st-location');
          await fields('#st-location-form',{label,latitude:latitude+.1,longitude,height:0});
          await loc('#st-location-form [type=submit]').click();
          await click('st-edit-location');
          await fields('#st-location-form',{latitude});
          await loc('#st-location-form [type=submit]').click();
          await loc('#st-edit-location').waitFor();
          sites.push(await treeID(label));
        }
        for(const vehicle of m.vehicles){
          await click('st-insert');await click('st-vehicle');
          await fields('#mission',{sourceType:{value:vehicle.perigeeKm?'circular':'keplerian'},propagator:{value:'two-body'},
            epoch:m.epoch,anomalyType:{value:'mean'},argument:0,...vehicle});
          await snap('spacecraft.png');
          await click('vehicle-add');
          vehicles.push(await treeID(vehicle.vehicleName));
        }
        assert.ok(vehicles.every(id=>id.startsWith('sat:'))&&sites.every(id=>id.startsWith('point:')));
        evidence.sites=sites;evidence.vehicles=vehicles;
        await click('st-script');
        await execute(version(m.geometry(sites,vehicles)));
        await page.getByText('Generate commands & register providers',{exact:true}).click();
        await loc('[name=providerPackage]').setInputFiles(file('provider.json',m.extension));
        await script('Check package').click();
        const mappings=loc('[name=extensionBinding]');
        for(const [i,key] of Object.values(m.bindings).entries())await mappings.nth(i).selectOption(key);
        await script('Check package').click();
        await script('Use editable commands').click();
        await snap('model.png');
        const commands=await readSource();await save('extension.script.json',commands);
        await execute();
        await execute(version([...m.setup,m.report]));
        await script('End').click();
        const last=await readSource();
        await script('Use edits').click();
        const edits=await readSource();
        await script('Previous script').click();
        assert.deepEqual(await readSource(),last);
        await script('Use edits').click();
        assert.deepEqual(await readSource(),edits);
        assert.ok(edits.commands.length>=m.sites.length*2+m.vehicles.length+3);
        assert.ok(edits.commands.every(c=>c.action==='replayEdit'));
        const download=await exportFile(script('Save script'),'recorded.json');
        assert.deepEqual(JSON.parse(download),edits);
        evidence.edits=edits.commands.length;
        await snap('recorded.png');
        recipe=m.recipe(vehicles);
        await save('input-study.json',recipe);
      }else{
        const upload=join(directory,'author','recorded.json');
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),script('Load script').click()]);
        await chooser.setFiles(upload);
        await page.waitForFunction(()=>document.querySelector('#st-source').value.includes('replayEdit'));
        await script('Check').click();await loc('.se-status').filter({hasText:/Ready/}).waitFor();
        assert.equal(await loc('#st-list [data-key^="sat:"]').count(),0);
        await execute();
        recipe=await json(directory,'author','saved-study.json');
      }
      if(m===second){
        await menu('Analysis',/^Study outputs/);
        await loc('#sd-specialist [name=studySource]').selectOption('spacecraft-systems/relaybus');
        await button('#sd-specialist','Run study').click();
        await loc('#sd-specialist .sd-notice').filter({hasText:/available outputs/}).waitFor();
        evidence.study=await loc('#sd-specialist .sd-notice').innerText();
        await snap('systems.png');
        const expected=(await load('second','evidence.json')).specialist.headline;
        evidence.power={};
        // Preserve the baseline operating point, independent of the trade.
        for(const field of ['minCharge','maxBalanceW']){
          const host='#sd-specialist';
          await fields(host,{studyQuantity:{value:'summary/'+field},studyBehavior:{value:'frozen'},studyId:'frozen-'+field});
          await button(host,'Bind output').click();
          await loc(host+' .sd-notice').filter({hasText:'Bound frozen-'+field}).waitFor();
        }
        await close('specialist');
        for(const field of ['minCharge','maxBalanceW']){
          await click('st-script');
          await loadSource({version:1,commands:[],request:{id:'frozen-'+field,mode:'at',time:relay.S}});
          await click('st-execute');
          await loc('#st-log').filter({hasText:'frozen-'+field}).waitFor();
          const value=JSON.parse(await loc('#st-log').textContent())[0].value;
          compare(value,expected[field],1e-9,field);
          evidence.power[field]=value;
        }
        assert.ok(evidence.power.maxBalanceW<1e-4);
      }
      await report('baseline');
      await menu('Analysis',/Parameter study/);
      await loc('#lt-file').setInputFiles(file('trade.json',recipe));
      await loc('#lt-status').filter({hasText:/64 cases/}).waitFor();
      await exportFile(loc('#lt-recipe'),'saved-study.json');
      await snap('recipe.png');
      const panel=loc('#lt-workflow');
      if(!replay){
        await panel.locator('summary').click();
        const pageSize=panel.getByLabel('First rows per result');
        await pageSize.fill('0');
        await click('lt-save-workflow');
        await panel.locator('.lt-alert').filter({hasText:'positive whole number'}).waitFor();
        await pageSize.fill('250');
        const draft=JSON.parse(await exportFile(loc('#lt-save-workflow'),'draft.workflow.json'));
        assert.deepEqual(draft.steps.map(s=>s.tool),['of_status','of_import','of_compute','of_study','of_results']);
        assert.deepEqual(draft.parameters.recipe,await json(session,'saved-study.json'));
      }
      await click('lt-run');
      await loc('#lt-open,#lt-status.lt-alert').first().waitFor({timeout:60000});
      assert.ok(await loc('#lt-open').isVisible(),await loc('#lt-status').innerText());
      const data=await exportFile(loc('#lt-csv'),'grid.csv');
      const external=await readFile(join(artifacts,m.key,m.csv),'utf8');
      evidence.trade=checkTrade(m,data,external);
      const archived=JSON.parse(await exportFile(button('#lab-trade','Save package · includes private data'),'synthetic-study.json'));
      const unrounded=archived.study.result.rows;
      const reference=textRows(external).slice(1);
      let max=0;
      for(const [i,row] of unrounded.entries()){
        assert.equal(row.index,+reference[i][0]-1);
        for(let k=0;k<recipe.metrics.length;k++){
          const v=+reference[i][k+12],tol=m===first?1e-9+1e-10*Math.abs(v):1e-9;
          max=Math.max(max,compare(row['m'+k],v,tol,'numeric study metric '+i+' '+k));
        }
      }
      assert.equal(unrounded.length,64);
      evidence.trade.archiveMax=max;
      await snap('trade.png');
      if(!replay){
        await panel.locator('summary').click();
        await panel.getByLabel('Report to run').selectOption(m.report.id);
        await panel.getByLabel('After the study').selectOption('case');
        await panel.getByLabel('First rows per result').fill(String(m.expectedRows));
        await snap('workflow.png');
        const doc=JSON.parse(await exportFile(loc('#lt-save-workflow'),'mission.workflow.json'));
        assert.equal(doc.parameters.caseIndex,m.expectedCase-1);
        assert.equal(doc.parameters.report,m.report.id);
        assert.deepEqual(doc.parameters.recipe,archived.study.recipe);
        assert.deepEqual(JSON.parse(doc.steps.find(s=>s.id==='load').args.text).project,archived.project);
      }
      await click('lt-open');
      await loc('#lab-trade').waitFor({state:'hidden'});
      await report('selected');
      await save('evidence.json',evidence);
    }catch(e){
      await snap('problem.png');
      console.error('Studio notices',(await loc('#st-status,.sd-notice,#lt-status,.se-status').allTextContents()).map(s=>s.slice(0,220)));
      throw e;
    }
  });
  return evidence;
}
const selected=process.argv.slice(2);
const result=[];
for(const mission of [first,second])if(!selected.length||selected.includes(mission.key)){
  const author=await exercise(mission,false);
  const replay=await exercise(mission,true);
  for(const step of ['trade','baseline','selected'])assert.deepEqual(author[step],replay[step]);
  for(const stage of ['baseline','selected']){
    const rows=async mode=>(await readFile(join(out,mission.key,mode,stage+'.ndjson'),'utf8')).trim().split('\n').flatMap(r=>JSON.parse(r).rows);
    assert.deepEqual(await rows('author'),await rows('replayed'));
  }
  result.push({author,replay});
}
if(!selected.length)await put(join(out,'evidence.json'),result);
console.log(JSON.stringify(result));
