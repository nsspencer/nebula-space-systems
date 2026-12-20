import assert from 'node:assert/strict';
import {parse} from 'csv-parse/sync';
import {session} from './cohesion-session.mjs';

export function survey(file,replay){
  return session(file,replay?'replay':'survey',async({l,click,button,load,script,snap,read,save,project,download,dir})=>{
    const {readFile}=await import('node:fs/promises');
    const prior=name=>readFile(dir+'/'+name,'utf8');
    const original=JSON.parse(await prior('coast-project.json')).project;
    await load(replay?'coast-blank.json':'coast-project.json');
    if(replay){
      await script(JSON.parse(await prior('coast-commands.json')));
      await l('#st-list [data-key^="sat:"]').first().waitFor();
      await snap('console');
    }
    const result=l('#st-list [data-key="output:'+original.workspace.outputs[0].id+'"]').first();
    await result.click();
    await click('#st-run');
    await l('#st-plot .st-map').waitFor({timeout:48000});
    await snap('map');
    const summary=await l('#st-plot .st-map-tools span').innerText();
    const status=await l('#st-status').innerText();
    assert.match(status,/Mean coverage [\d.]+% of time/);
    const csv=await download('map.csv',()=>button('#st-plot','CSV'));
    const rows=parse(csv,{skip_empty_lines:true});
    const cells=rows.slice(1);
    const sum=fn=>cells.reduce((t,r)=>t+fn(r),0);
    const area=sum(r=>+r[5]),met=sum(r=>r.at(-1)>=1?+r[5]:0)/area*100;
    const mean=sum(r=>+r[5]*r.at(-1))/area;
    assert.equal(cells.length,120);
    assert.ok(met>0&&met<100);
    assert.ok(summary.includes(met.toFixed(3)+'% area met'),summary);
    assert.ok(summary.includes(mean.toFixed(3)+' count'),summary);
    const overflow=await l('#st-plot .st-map-tools').evaluate(n=>n.scrollWidth-n.clientWidth);
    assert.equal(overflow,0);
    console.log({summary,status,met,mean,overflow});
    if(replay)assert.equal(csv,await prior('survey-map.csv'),'GUI replay changed the CSV data');
    if(!replay){
      await button('#st-plot','Sources…');
      const box=l('dialog.st-choices');
      assert.match(await box.innerText(),/Estuary 01/);
      await box.locator('[name=match]').fill('Estuary imager');
      await snap('sources');
      await box.locator('[name=match]').press('Enter');
      assert.equal(await l('#st-inspect h2').innerText(),'Estuary imager');
      await button('#st-plot','2D / 3D layer');
      await l('.ef-key:visible').waitFor();
      await button('#st-plot','2D / 3D layer');
      await l('#st-plot [aria-label="Inspect extreme locations"]').selectOption('highest');
      await button('#st-plot','Contacts');
      await l('#st-plot .st-site-view tbody tr').first().waitFor();
      await snap('contacts');
      const contacts=await download('contacts.csv',()=>button('#st-plot','CSV'));
      assert.match(contacts,/Entry UTC,Exit UTC/);
      await button('#st-plot','← Map');
    }
    const p=await project('project.json');
    for(const key of ['records','lab','coverageDefinitions'])assert.deepEqual(p[key],original[key],key);
    assert.deepEqual(p.workspace.outputs,original.workspace.outputs,'coverage results');
    await save('evidence.json',{cells:cells.length,area,met,mean,summary,status,overflow,identicalProjectInputs:true,matchedCSV:replay||undefined});
  });
}
