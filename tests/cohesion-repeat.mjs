import {session} from './cohesion-session.mjs';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

export function repeat(file,tag){
  return session(file,tag+'-repeat',async({dir,load,script,l,project,menu,click,button,snap,choose,download})=>{
    const prior=name=>readFile(dir+'/'+tag+'-'+name,'utf8');
    const source=JSON.parse(await prior('project.json')).project;
    await load(tag+'-blank.json');
    await script(JSON.parse(await prior('commands.json')));
    await l('#st-list [data-key^="sat:"]').first().waitFor();
    const next=await project('project.json');
    for(const key of ['records','targets','lab'])assert.deepEqual(next[key],source[key],key);
    for(const key of ['engineering','pnt'])assert.deepEqual(next.workspace[key],source.workspace[key],key);
    await l('#st-list [data-key^="sat:"]').first().click();
    if(tag==='nav'){
      const host='#sd-pnt';
      await menu('Analysis',/Positioning, navigation/);
      await button(host,'Run study');await l(host+' .pnt-report').waitFor({timeout:36000});
      assert.equal(await l(host+' .rd-summary').innerText(),await prior('overview.txt'));
      await choose(host,'result','observations');await choose(host,'observables','measurements');
      await button(host,'Export run…');
      const csv=await download('observations.csv',()=>click('#se-download'));
      const rows=s=>s.slice(s.indexOf('\n')+1);
      const baseline=await prior('observations.csv');
      assert.ok(rows(csv)===rows(baseline),'Observations differ on replay');
      console.log(rows(csv).trim().split('\n').length-1,'identical observation rows');
    }else if(tag==='systems'){
      const host='#sd-engineering';
      await click('#sd-engineering-open');await button(host,'Run mission');
      await l(host+' .en-cards').first().waitFor({timeout:48000});
      const report=JSON.parse(await download('review.json',()=>button(host,'Full review')));
      const baseline=JSON.parse(await prior('review.json'));
      assert.deepEqual(report.review.metrics,baseline.review.metrics);
      assert.deepEqual(report.review.requirements,baseline.review.requirements);
      console.log(Object.keys(report.review.metrics).length,'identical review metrics, requirements match');
    }else{
      const chain=source.lab.nodes.find(n=>n.chain);
      await l('#st-list [data-key="'+chain.id+'"]').first().dblclick();
      await l('#sd-chain .sd-summary table tr').first().waitFor({timeout:35000});
      await button('#sd-chain','Results');
      const csv=await download('service.csv',()=>button('#sd-chain','Export service CSV'));
      assert.equal(csv,await prior('service.csv'));
      console.log('Identical link service intervals');
    }
    await snap('result');
  });
}
