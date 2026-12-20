// Score exactly 24, 72 and 168 hours from each precise seed.
// The resulting file is a frozen, auditable record of the comparisons.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {catalog,june,starts,makeForecast,predict,precise,score,checkpoints,DAY} from './forecast.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url));
const holdout=process.argv.includes('--june');
const files=holdout?['truth-june','truth-june-environment']:['truth-science','truth-sentinel','truth-sentinel-2019','truth-gnss','truth-slr','truth-environment','realized-weather','swarm-parameters'];
const sha256=Object.fromEntries(files.map(key=>[key,createHash('sha256')
  .update(read('inputs/'+key+'.json').toString().replaceAll('\r\n','\n')).digest('hex')]));
const realized=JSON.parse(read('inputs/realized-weather.json'));
const series=spec=>score(spec.name,predict(spec));
const runs=[];
for (const id of Object.keys(holdout?june:catalog)) for (const day of holdout?['june']:starts(id)){
  const old=makeForecast(id,day);
  const {spec}=makeForecast(id,day,precise(id));
  const {spec:fittedSpec,calibration}=makeForecast(id,day,precise(id),true);
  const previous=series(old.spec);
  const current=series(spec);
  const fit=calibration?.skip ? null : series(fittedSpec);
  const {start,altitudeKm,maneuvers}=current;
  const output={id,day,start,altitudeKm,maneuvers,calibration,spec,previous:previous.series,current:current.series};
  if(fit){output.fit=fit.series;output.fittedForces=fittedSpec.forces}
  if (!holdout && (id==='SWA'||id==='SWB')){
    const midnight=Math.floor(start/DAY)*DAY;
    const weather=realized.filter(([t])=>t>=midnight&&t<=midnight+7*DAY);
    if(weather.length!==8)throw Error('Incomplete weather');
    output.hindsight=series({...spec,forces:{...spec.forces,weather}}).series;
  }
  runs.push(output);
  console.log(id,day,'v2',...checkpoints(previous),'v3',...checkpoints(current),'prior',...(fit?checkpoints(fit):[]));
}
if(runs.length!==(holdout?15:51))throw Error('Incomplete forecast matrix');
const path=new URL(holdout?'inputs/forecast-june.json':'inputs/forecast-results.json',import.meta.url);
writeFileSync(path,JSON.stringify({sha256,runs})+'\n');
