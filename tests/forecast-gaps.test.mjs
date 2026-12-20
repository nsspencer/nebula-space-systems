import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import * as library from 'satellite.js';
import {createVehicle} from '../public/vehicles.mjs';
import {satelliteRecord,stateAt} from '../public/astro.mjs';
import {createScenario,exportScenario} from '../public/scenarios.mjs';
import {fromTeme} from '../public/orbit-exchange.mjs';
import {replayForecasts,forecastCsv,recoveredVehicle} from '../public/orbit-estimation.mjs';

const start=Date.UTC(2024,2,10),step=300000,end=start+86400000;
const record=createVehicle({name:'C01',epoch:start,kind:'ideal',perigeeKm:35786,inclination:3,raan:50,
  propagator:'advanced',forces:{gravity:2,moon:false,sun:false,srp:false,iau:true,inertialAxes:true}},library);
const sat=satelliteRecord(record,library),data=new Map();
const scenarios=[new File([exportScenario(createScenario({start,end,records:[record]}))],'demo.json')];
function sample(i){
  if(!data.has(i)){
    const t=start+i*step,{position:p,velocity:v}=stateAt(sat,t,library);
    data.set(i,[t,p.x,p.y,p.z,v.x,v.y,v.z]);
  }
  return data.get(i);
}
function sp3(lo,hi,{name='samples',gzip=false,offset,mark,predict}={}){
  const lines=['#dP2024 03 10 00 00 00 '+(hi-lo+1)+' ORBIT IGS20 FIT DEMO',
    '## 2305 0.00000000 300.00000000 60379 0.0000000000000','%c M cc UTC ccc cccc cccc'];
  for(let i=lo;i<=hi;i++){
    const [t,...pv]=fromTeme(sample(i),'ITRF',record[16].forces,library);
    const stamp=new Date(t).toISOString().slice(0,19).replace(/[-T:]/g,' ');
    if(offset===i)pv[0]+=1;
    const xyz=pv.slice(0,3).map(v=>v.toFixed(6).padStart(14)).join('');
    lines.push('*  '+stamp+'.00000000',('PC01'+xyz+' 999999.999999').padEnd(78)+(mark===i?'M':' ')+(predict===i?'P':' '));
  }
  const text=[...lines,'EOF'].join('\n');
  return new File([gzip?gzipSync(text):text],name+'.SP3'+(gzip?'.gz':''));
}
const solve=(references,recovery='none')=>replayForecasts({scenarios,references,recovery},library);
const first=sp3(0,38,{name:'first'}),last=sp3(240,288,{gzip:true});
test('post-gap recovery never updates the original score and includes all withheld epochs in RMS and peak',async()=>{
  const original=await solve([first,last]),fit=await solve([last,first],'fit25');
  assert.deepEqual(original.issues,[]);assert.deepEqual(fit.issues,[]);
  const a=original.rows[0].checks[0],b=fit.rows[0].checks[0];
  assert.equal(a.metres,b.metres);
  assert.equal(a.recovered,undefined);
  assert.equal(b.gaps,1);assert.equal(b.recovered.method,'fit25');
  assert.equal(b.recovered.count,24);
  assert.equal(b.recovered.cutoff,start+264*step);
  assert.equal(b.recovered.firstTime,start+265*step);
  assert.equal(b.recovered.seconds,7200);
  assert.ok(b.recovered.metres<1);
  const row=fit.rows[0],seed=row.diagnostics.gaps[0].recovery;
  const restarted=recoveredVehicle({name:row.name,seed,model:row.recoveryModel,revision:'control',reference:row.reference},library);
  assert.notEqual(restarted[0],record[0]);
  assert.equal(restarted[2],seed.time);
  assert.equal(restarted[16].positionFit.method,'fit25');
  assert.equal(restarted[16].positionFit.revision,'control');
  assert.deepEqual(restarted[16].forces,record[16].forces);
  const state=stateAt(satelliteRecord(restarted,library),end,library);
  const pos=fromTeme([end,...Object.values(state.position),...Object.values(state.velocity)],'ITRF',record[16].forces,library);
  const target=fromTeme(sample(288),'ITRF',record[16].forces,library).slice(1,4).map(x=>+x.toFixed(6));
  assert.ok(Math.abs(1000*Math.hypot(...target.map((x,i)=>pos[i+1]-x))-b.recovered.metres)<.001);
  assert.equal(fit.rows[0].diagnostics.gaps[0].spanSeconds,202*300);
  const changed=await solve([first,sp3(240,288,{offset:272,gzip:true})],'fit25');
  const c=changed.rows[0].checks[0];
  assert.deepEqual(changed.rows[0].diagnostics.gaps[0].recovery,fit.rows[0].diagnostics.gaps[0].recovery);
  assert.equal(c.recovered.metres,b.recovered.metres);
  assert.ok(c.recovered.peakM>999);
  assert.ok(c.recovered.rmsM>200);
  assert.equal(c.recovered.peakTime,start+272*step);
  assert.match(forecastCsv(changed),/day1_new_peak_utc/);
  const short=await solve([first,last],'end9');
  assert.equal(short.rows[0].checks[0].recovered.count,40);
});
test('earlier maneuver markers persist across files, prediction flags stay distinct, consecutive archives are continuous',async()=>{
  const before=sp3(0,38,{mark:12,predict:19});
  const fit=await solve([before,last],'fit25');
  assert.equal(fit.rows[0].checks[0].flags,1);
  assert.equal(fit.rows[0].checks[0].gaps,3);
  assert.equal(fit.rows[0].diagnostics.windows.length,1);
  const continuous=await solve([first,sp3(39,239),last]);
  assert.equal(continuous.rows[0].checks[0].gaps,0);
  assert.equal(continuous.rows[0].diagnostics.gaps.length,0);
});
test('short samples, overlapping archives and targets in the seed interval cannot be counted as recovery',async()=>{
  const partial=await solve([first,sp3(280,288)],'fit25');
  assert.match(partial.rows[0].diagnostics.gaps[0].recoveryError,/25 consecutive/);
  const overlap=await solve([first,first,last],'fit25');
  assert.equal(overlap.rows[0].diagnostics.overlap,true);
  assert.equal(overlap.rows[0].checks[0].recovered,undefined);
  const cutoff=await solve([first,sp3(264,288)],'fit25');
  assert.match(cutoff.rows[0].checks[0].recoveryError,/inside/);
  assert.equal(cutoff.rows[0].checks[0].recovered,undefined);
  await assert.rejects(()=>solve([first],'unsupported'),/recovery method/);
});
test('when velocities are supplied, the new forecast starts at the first post-gap state',async()=>{
  const iso=i=>new Date(start+i*step).toISOString();
  const rows=Array.from({length:13},(_,i)=>iso(i+276)+' '+sample(i+276).slice(1).join(' '));
  const oem=new File([['CCSDS_OEM_VERS = 2.0','META_START','OBJECT_NAME = C01','TIME_SYSTEM = UTC',
    'CENTER_NAME = EARTH','REF_FRAME = TEME','START_TIME = '+iso(276),'STOP_TIME = '+iso(288),'META_STOP',...rows].join('\n')],'post.oem');
  const result=await solve([first,oem],'fit25');
  assert.deepEqual(result.issues,[]);
  const b=result.rows[0].checks[0].recovered;
  assert.equal(b.method,'file');assert.equal(b.cutoff,start+276*step);assert.equal(b.count,12);
  assert.ok(b.metres<.01);
});
