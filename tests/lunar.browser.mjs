import assert from 'node:assert/strict';
import {inspectStudy} from './open-study-check.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {config,policy,compare,earthCase,compareEarth} from './lunar-case.mjs';
import {runSession} from './estimation-session.mjs';

const time=t=>new Date(t).toISOString().slice(0,16),earth=process.argv.includes('--earth');
const start=earth?Date.parse(earthCase.epoch):config.start,end=earth?start+earthCase.hours*3600000:config.end;
const score=earth?compareEarth:compare;
await runSession({name:earth?'Selene Earth transit':'Selene lunar relay',epoch:time(start),end:time(end),
  commands:[],openEstimation:false,area:'Lunar-validation'},async({page,menu,snap,folder})=>{
  const w=page.locator('#sd-lunar'),field=k=>w.locator('[name="'+k+'"]'),button=name=>w.getByRole('button',{name,exact:true});
  const trace=async(name,file)=>{
    const [event]=await Promise.all([page.waitForEvent('download'),button(name).click()]);
    const text=(await readFile(await event.path(),'utf8')).replace(/^\uFEFF/,'');
    await writeFile(join(folder,file),text);return text;
  };
  try{
    await menu('Analysis',/Lunar mission/);
    for(const [key,value] of Object.entries({name:config.name,...config.orbit,...config.station,
      mask:config.mask,stepSeconds:config.stepSeconds,searchSeconds:config.searchSeconds,relayName:'Equatorial relay'}))
      await field(key).fill(String(value));
    for(const [key,value] of Object.entries(policy.relay))await field('relay_'+key).fill(String(value));
    await field('axisKm').fill('1738');await button('Preview').click();
    await w.getByText(/Periapsis must clear/).waitFor();
    await field('axisKm').fill(String(config.orbit.axisKm));
    await w.locator('summary').scrollIntoViewIfNeeded();
    await snap('design.png');
    const recipe=JSON.parse(await trace('Commands JSON','commands.json'));
    const id=recipe.commands.at(-1).id;
    await button('Preview').click();
    await button('Results JSON').waitFor();
    const result=JSON.parse(await trace('Results JSON','result.json')),evidence=score(result);
    await writeFile(join(folder,'comparison.json'),JSON.stringify(evidence,null,2));
    const csv=await trace('Samples CSV','samples.csv');
    assert.ok(csv.includes(result.run.revision));
    assert.equal(result.run.state,'frozen');
    assert.equal(await inspectStudy(w,'track/altitudeKm'),result.run.revision);
    assert.equal(csv.trim().split(/\r?\n/).length,result.samples.length+1);
    await field('quantity').selectOption(earth?'earthUmbraDeg':'stationElevationDeg');
    await field('contact').selectOption(earth?'earthUmbra':'station');
    const rows=await trace('Contacts CSV',earth?'earth-umbra.csv':'station.csv');
    assert.equal(rows.trim().split(/\r?\n/).length,earth?3:7);
    await w.getByRole('slider').fill(earth?'220':'8');
    await button('Preview').scrollIntoViewIfNeeded();
    await snap('ground-track.png');
    await button('Insert into Workbench').click();
    await w.waitFor({state:'hidden'});
    await page.locator('[data-key="'+id+'"]').first().waitFor();
    await snap('workspace.png');
    await page.locator('#st-inspect').getByRole('button',{name:'Run & plot',exact:true}).click();
    await page.locator('.sd-docstatus:not(.sd-warning)').filter({hasText:/Sample 120 s.*Search 15 s/}).first().waitFor();
    await snap('report.png');
    await menu('Analysis',/Lunar mission/);
    const source=recipe.commands.find(c=>c.spec.params?.quantity==='altitudeKm');
    await field('source').selectOption(source.id);
    assert.equal(await field('longitudeDeg').inputValue(),String(config.station.longitudeDeg));
    await button('Preview').click();
    await button('Results JSON').waitFor();
    score(JSON.parse(await trace('Results JSON','reopened.json')));
    console.log(JSON.stringify({folder,channels:recipe.commands.at(-1).spec.channels.length,worst:evidence.worst??evidence,failures:evidence.failures}));
  }catch(error){
    console.error(await w.allTextContents());await snap('failed.png');throw error;
  }
});
