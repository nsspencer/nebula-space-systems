import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {readIrene,readIreneFile,readIrenePair} from '../public/radiation-irene.mjs';
import {spectrum} from '../public/radiation-settings.mjs';
import {doseAt} from '../public/radiation-transport.mjs';

// Constructed AP9 data for deterministic checks. No part of these fluences
// is a prediction of an orbit or a reproduction of a mission run.
const sample=`# Irene Model output file: path/run.AP9.output_mean_flux.txt
# Irene Software Version: 1.58.001
# Model type: AP9
# Particle species: p+
# Flux type: 1PtDiff
# Flux direction: Omnidirectional
# Energy levels (keV): 100 1000 2e4
# Time format: Year, Month, Day, Hour, Minute, Seconds
# Data Delimiter: comma
# datetime(year,mon,day,hr,min,sec),posx(km),posy(km),posz(km),flux,flux,flux(#/cm^2/s/keV)
2024,2,29,23,59,59.5,1,-3,4,2,3,1
2024,3,1,0,0,0.5,1,-3,4,4,3,9
2024,3,1,0,0,4.5,1,-3,4,8,3,9`;
const integrated=sample.replace('mean_flux','mc_fluenceFull_agg_pctile_95')
  .replaceAll(',flux',',fluence').replace('/s/','/');
test('native AP9 mean flux integrates irregular UTC intervals across leap day, normalizes keV, and round trips through Studio',()=>{
  const {csv,source}=readIrene(sample.replaceAll('\n','\r\n'),'proton');
  assert.deepEqual(spectrum(csv,'Proton'),{energy:[.1,1,20],fluence:[27000,15000,41000]});
  assert.match(source,/AP9 v1.58.001 .*5 s sampled/);
  assert.ok(!source.includes('path'));
  const doy=sample.replace('Year, Month, Day, Hour, Minute, Seconds','Year, day_of_year.frac')
    .replace('year,mon,day,hr,min,sec','year,ddd.frac')
    .replace('2024,2,29,23,59,59.5','2024,366.5').replace('2024,3,1,0,0,0.5','2025,1').replace('2024,3,1,0,0,4.5','2025,1.25');
  assert.deepEqual(spectrum(readIrene(doy,'proton').csv,'Proton').fluence,[259200000,194400000,410400000]);
});
test('paired outputs must agree throughout the trajectory as well as on run metadata',async()=>{
  const p=sample.replace('2e4','2e3');
  const e=p.replaceAll('AP9','AE9').replace('p+','e-');
  const pair=(a,b)=>readIrenePair([new Blob([a]),new Blob([b])]);
  const valid=await pair(p,e);
  assert.equal(valid.seconds,5);
  assert.equal(valid.electron,valid.proton);
  assert.deepEqual(await pair(e,p),valid);
  const full=species=>integrated.replace('run.', 'OF_321_20240229T235959500Z_20240301T000004500Z_1000ms.')
    .replace('2e4','2e3').replaceAll('AP9',species).replace('p+',species==='AE9'?'e-':'p+')
    .split('\n').filter((s,i,rows)=>s.startsWith('#')||i===rows.length-1).join('\n');
  const mission=await pair(full('AE9'),full('AP9'));
  assert.equal(mission.id,'321');assert.equal(mission.seconds,5);
  await assert.rejects(pair(full('AE9'),full('AP9').replace('OF_321','OF_322')),/Outputs differ/);
  await assert.rejects(pair(...['AE9','AP9'].map(s=>full(s).replace('20240301','20240302'))),/conflict/);
  await assert.rejects(pair(e,e),/each species/);
  for(const [a,b] of [['1.58.001','1.57.004'],['0,0,0.5','0,0,1.5'],['0.5,1,-3,4','0.5,1,-4,4'],['mean_flux','mc_flux_001']])
    await assert.rejects(pair(p,e.replace(a,b)),/Outputs differ/);
});
test('terminal cumulative fluence is used once and does not require another mission multiplier',()=>{
  const r=readIrene(integrated,'proton');
  assert.equal(r.csv,'0.1,8000\n1,3000\n20,9000');
  assert.match(r.source,/mc_fluenceFull_agg_pctile_95/);
  assert.equal(readIrene(integrated.split('\n').slice(0,-2).join('\n'),'proton').csv,'0.1,2000\n1,3000\n20,1000');
});
test('declines species, unit, direction, metadata, aggregation, timestamp and sample ambiguities',()=>{
  assert.throws(()=>readIrene(sample,'electron'),/matching/);
  for(const [a,b] of [['p+','e-'],['1PtDiff','Integral'],['Omnidirectional','Unidirectional'],
    ['(keV)','(MeV)'],['100 1000','100 100'],['100 1000','10 1000'],['2e4','2e7'],
    ['AP9.output','AE9.output'],['mean_flux','pctile_flux_95'],['mean_flux','mc_flux_agg_pctile_95'],
    ['mean_flux','mc_fluxRunAvg_001'],['mean_flux','unknown_flux'],['/s/keV','/s/MeV'],
    ['2024,2,29','2023,2,29'],['0,0,4.5','0,0,0.5'],['8,3,9','-1,3,9'],['8,3,9','8,,9'],['8,3,9','8,3,NaN'],
    ['# Model type: AP9','# Model type: AP9\n# Model type: AP9']]){
    assert.throws(()=>readIrene(sample.replace(a,b),'proton'),/IRENE/,a+' -> '+b);
  }
  assert.throws(()=>readIrene(integrated.replace('8,3,9','2,3,9'),'proton'),/decreases/);
  assert.throws(()=>readIrene(integrated.replace('fluenceFull','fluenceIntv'),'proton'),/native/);
  assert.throws(()=>readIrene(sample.split('\n').slice(0,-2).join('\n'),'proton'),/two timestamps/);
});

const folder=new URL('../.orbital-cache/radiation/',import.meta.url);
test('file streaming preserves CRLF, UTF-8, split numbers and a final row without newline',async()=>{
  const raw='\uFEFF# Référence ☀\n'+sample.replaceAll('\n','\r\n').replace('8,3,9','8.0e+0,3,9');
  const bytes=new TextEncoder().encode(raw);
  const expected=readIrene(sample,'proton');
  assert.deepEqual(await readIreneFile(new Blob([raw]),'proton'),expected);
  for(const size of [1,7,32,113]){
    let i=0;
    const stream=new ReadableStream({pull(c){
      if(i>=bytes.length)return c.close();
      c.enqueue(bytes.slice(i,i+size));i+=size;
    }});
    assert.deepEqual(await readIreneFile({stream:()=>stream},'proton'),expected);
    assert.equal(stream.locked,false);
  }
});

test('large generated flux stream needs no complete-file text or array buffer',async()=>{
  const header=sample.slice(0,sample.indexOf('2024,')).replace('Year, Month, Day, Hour, Minute, Seconds','Modified Julian Date')
    .replace('year,mon,day,hr,min,sec','mjd');
  const encoder=new TextEncoder(),n=65537;
  let row=0;
  const file={
    text(){assert.fail('whole-file read');},
    arrayBuffer(){assert.fail('whole-file buffer');},
    stream:()=>new ReadableStream({
      start(c){c.enqueue(encoder.encode(header));},
      pull(c){
        if(row===n)return c.close();
        let batch='';
        for(let i=0;i<512&&row<n;i++,row++)batch+=(51000+row/1024)+',1,-2,3,1,3,5\n';
        c.enqueue(encoder.encode(batch));
      }
    })
  };
  const r=await readIreneFile(file,'proton');
  assert.equal(row,n);
  assert.deepEqual(spectrum(r.csv,'Proton').fluence,[1,3,5].map(k=>k*64*86400*1000));
});

test('a format error cancels the underlying byte stream and reports the row',async()=>{
  let cancelled=false;
  const stream=new ReadableStream({
    pull(c){c.enqueue(new TextEncoder().encode(sample.replace('8,3,9','8,-1,9')+'\n'));},
    cancel(){cancelled=true;}
  });
  await assert.rejects(readIreneFile({stream:()=>stream},'proton'),/Negative .*line 13/);
  assert.ok(cancelled);
  assert.equal(stream.locked,false);
  await assert.rejects(readIreneFile(new Blob([]),'proton'),/no data/);
  await assert.rejects(readIreneFile(new Blob([new Uint8Array([0xF0,0x90])]),'proton'),TypeError);
});

const fixtures=[
  ['Run1.AE9.CLoutput_mc_fluence_agg_pctile_75.txt','304fd48094a5678f85fea9b3f46ea0436766d05378f9df0081126d654649b197'],
  ['Run1.AE9.CLoutput_mc_fluence_agg_pctile_95.txt','aec964d77149f532f00a8f25170c29d86fa41fc1fe6c91f2d40e5aeaf6472f3f'],
  ['Run2.AE9.output_pctile_flux_75.txt'],['Run3.AE9.output_pctile_flux_75.txt']
];
test('four SpacePy native fixtures, including all 42 terminal channels against SpacePy 0.8.0 readFile',{
  skip:fixtures.every(([file])=>existsSync(new URL(file,folder)))?false:'Optional upstream fixtures, see RADIATION-IRENE.md'
},async()=>{
  for(const [file,hash] of fixtures){
    const text=readFileSync(new URL(file,folder),'utf8');
    if(!hash){
      assert.throws(()=>readIrene(text,'electron'),/Percentile flux/);
      await assert.rejects(readIreneFile(new Blob([text]),'electron'),/Percentile flux/);
      continue;
    }
    const result=await readIreneFile(new Blob([text]),'electron');
    assert.deepEqual(result,readIrene(text,'electron'));
    const {energy,fluence}=spectrum(result.csv,'Electron');
    assert.equal(energy.length,21);
    const values=Buffer.alloc(8*42);
    [...energy,...fluence].forEach((v,i)=>values.writeDoubleLE(v,i*8));
    assert.equal(createHash('sha256').update(values).digest('hex'),hash);
    const ref=JSON.parse(readFileSync(new URL('../validation/radiation-ireplay.json',import.meta.url),'utf8')).find(row=>row.file===file);
    for(const [i,mm] of ref.depths.entries()){
      const trial=doseAt({electron:{energy,fluence}},mm);
      assert.ok(Math.abs(trial.total/ref.doses[i].total-1)<.002,file+' · '+mm+' mm');
    }
  }
});
