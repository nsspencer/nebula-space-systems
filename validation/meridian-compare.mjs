// Compare identical inputs at identical sampling, then check event timing.
// Never discard an undefined revisit, no-access site, or count discrepancy.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const cache='.orbital-cache/meridian/';
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const ref=json('validation/meridian-reference.json');
const events=json(cache+'global-events.json');
const result={model:ref.method,source:'Two voting rules, a complete 1° grid and a UTC day',columns:ref.columns,
  sensitivity:json(cache+'sensitivity.json'),checks:{}};
const issues=[];
function chrome(){
  const data={};
  for(const [i,name] of ['one-or-more','two-or-more'].entries()){
    const rows=readFileSync(cache+name+'-browser.csv','utf8').trim().split(/\r?\n/);
    data[i+1]=rows.slice(1).map(row=>row.split(',').slice(-7).map(x=>x===''?null:Number(x)));
  }
  return {columns:ref.columns,data};
}
const modes=['sampled','refined'];
if(process.argv.includes('--browser'))modes.push('browser');
for(const mode of modes){
  const study=mode==='browser'?chrome():json(cache+'studio-'+mode+'.json');
  assert.deepEqual(study.columns,ref.columns);
  const tolerances=mode==='sampled'?[1e-10,0,1e-9,0,0,0,0]:[.0001,.002,.002,.002,0,0,.002];
  for(const count of [1,2]){
    const reference=(mode==='sampled'?ref.sampled:events.refined)[count];
    const computed=study.data[count];
    assert.equal(reference.length,64800);assert.equal(computed.length,64800);
    const name=mode+'-'+count;
    const checks=result.checks[name]={};
    const summary=rows=>{
      let area=0,covered=0,locationsReached=0,revisited=0,passes=0,delay=0,revisitArea=0,longest=0;
      for(const [i,r] of rows.entries()){
        const w=Math.cos((Math.floor(i/360)-89.5)*Math.PI/180);
        area+=w;covered+=w*r[0];
        if(r[4])locationsReached++;
        longest+=w*r[1];
        if(r[2]!=null){revisited++;delay+=w*r[2];revisitArea+=w;}
        passes+=r[4];
      }
      return {meanCoveragePct:covered/area,meanInternalGapS:delay/revisitArea,
        meanLongestGapS:longest/area,locationsReached,revisited,passes};
    };
    checks.studio=summary(computed);
    checks.orekit=summary(reference);
    checks.metrics={};
    for(const [j,k] of ref.columns.entries()){
      let maxAbs=0,sum=0,valid=0,missing=0,failed=0;
      for(const [i,row] of computed.entries()){
        const a=row[j],b=reference[i][j];
        if(a===null&&b===null){missing++;continue;}
        const d=Number.isFinite(a)&&Number.isFinite(b)?Math.abs(a-b):Infinity;
        if(d>tolerances[j]){
          if(failed<3)issues.push({name,k,lat:Math.floor(i/360)-89.5,lon:i%360-179.5,actual:a,expected:b});
          failed++;
        }
        maxAbs=Math.max(d,maxAbs);sum+=d;valid++;
      }
      checks.metrics[k]={valid,missing,maxAbs,meanAbs:sum/valid,tolerance:tolerances[j],failed};
    }
    console.log(name,checks.studio,'max errors',Object.values(checks.metrics).map(x=>x.maxAbs));
  }
}
if(issues.length)console.log(issues.slice(0,12));
assert.equal(issues.length,0,'Inspect discrepancies before accepting this validation');
writeFileSync('output/Meridian/validation.json',JSON.stringify(result,null,2)+'\n');
