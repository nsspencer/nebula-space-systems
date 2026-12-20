// Compare shipping code against a fixed, independent SI reference. The
// reference never supplies initial states, forces, inputs or burn targets.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import * as library from 'satellite.js';
import {importScenario} from '../public/scenarios.mjs';
import {coverageInputs} from '../public/definitions.mjs';
import {computeCoverage,coverageDiagnostics,qualifiedContacts} from '../public/coverage.mjs';
import {withStudyArcs,attachTrajectory,idealState} from '../public/trajectory.mjs';
import {orbitUncertainty} from '../public/forces.mjs';
import {computeOrbitAnalysis} from '../public/orbit-analysis.mjs';
import {dynamics} from './tidewatch-studio.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const reference=JSON.parse(read('fleet-reference.json')),network=JSON.parse(read('fleet-network.json'));
export const tolerances={
  gcrfM:.02,itrfM:.02,gcrfMps:.00002,itrfMps:.00002,
  dvMps:1e-6,apsisS:1e-5,fuelKg:1e-6,
  stationMs:1.5,cameraMs:1.5,daylightMs:1.5,groupMs:1.5,grazingMs:2,
  frameMs:1,transferMs:1,bytes:2000,areaPct:1e-8,covariance:1e-5
};

export function compareFleet(){
  const project=importScenario(read('../output/Tidewatch-fleet.json'));
  const {start,records,targets}=project;
  assert.equal(start,Date.parse(reference.epoch));
  assert.equal(records.length,3);
  const summary={max:{},checks:{},unlit:0,nullPasses:0};
  const verify=(key,err)=>{
    assert.ok(Number.isFinite(err)&&Math.abs(err)<=tolerances[key],key+' error '+err+' exceeds '+tolerances[key]);
    summary.max[key]=Math.max(summary.max[key]??0,Math.abs(err));
    summary.checks[key]=(summary.checks[key]??0)+1;
  };
  const edges=(key,expected,actual)=>{
    assert.equal(actual.length,expected.length,key+' window count');
    expected.forEach(([a,b],i)=>{
      verify(key,actual[i].start-start-1000*a);
      verify(key,actual[i].end-start-1000*b);
    });
  };
  return withStudyArcs(()=>{
    const input=coverageInputs(project),result=computeCoverage(input,library);
    assert.equal(result.cells.length,reference.merged.length);
    for(const [i,truth] of reference.fleet.entries()){
      const r=records[i],id=r[0],actual=dynamics({...project,records:[r]});
      assert.equal(actual.burns.length,truth.burns.length);
      actual.burns.forEach((b,j)=>{
        verify('apsisS',b.t-truth.burns[j].t);
        verify('dvMps',b.dv-truth.burns[j].dv);
        verify('fuelKg',b.fuel-truth.burns[j].fuel);
      });
      for(const state of truth.states){
        const row=actual.states.find(a=>a[0]===state[0]);
        for(const [j,key] of ['gcrfM','gcrfMps','itrfM','itrfMps'].entries()){
          const k=3*j+1;
          verify(key,Math.hypot(...row.slice(k,k+3).map((x,l)=>x-state[k+l])));
        }
      }
      for(const [j,terminal] of truth.terminals.entries()){
        const station=targets[j];
        const raw=result.delivery.contacts.filter(c=>c.satId===id&&c.station===station.id);
        edges('stationMs',terminal.intervals,raw);
        const {edges:limits,mask,time}=terminal.grazing,begin=start+Math.round(1000*time)-15000;
        const graze=angle=>computeOrbitAnalysis(r,station,begin,angle,library,begin+30000).access;
        edges('grazingMs',[limits],graze(mask));
        assert.equal(graze(mask+.0002).length,0,'Mask just above peak must exclude the pass');
        summary.nullPasses++;
      }
      for(const [j,c] of truth.cells.entries()){
        const cell=result.cells[j],a=cell.assetContacts.find(o=>o.id===id);
        assert.equal(cell.latitude,c.latitude);assert.equal(cell.longitude,c.longitude);
        edges('cameraMs',c.unfiltered??[],a.attitude);
        edges('daylightMs',c.intervals,a.intervals);
        for(const [enter,leave] of c.unfiltered??[]){
          const t=(enter+leave)/2;
          if(c.intervals.some(([l,h])=>l<=t&&t<h))continue;
          const why=coverageDiagnostics(cell,result.settings,start+Math.round(t*1000),result.satellites);
          assert.equal(why.rows.find(m=>m.recordId===id).status,'Target lighting');
          summary.unlit++;
        }
      }
    }
    let area=0,totalArea=0;
    for(const [i,c] of result.cells.entries()){
      edges('groupMs',reference.merged[i].windows,c.intervals);
      assert.equal(qualifiedContacts(c.assetContacts,{...result.settings,requiredCount:2}).length,0,
        'Independent sensor windows never overlap on the same cell.');
      if(c.intervals.length)area+=c.areaKm2;
      totalArea+=c.areaKm2;
    }
    verify('areaPct',100*area/totalArea-reference.areaPct);
    const {observations,stats}=result.delivery;
    assert.equal(observations.length,network.rows.length);
    const reason={delivered:null,busy:'Vehicle busy',slew:'Slew or settling time',partial:'Contact after deadline',no_capacity:'Vehicle busy'};
    for(const [i,o] of observations.entries()){
      const expected=network.rows[i];
      assert.equal(o.satId,records[expected.bus][0]);
      assert.deepEqual(o.locations.slice().sort((a,b)=>a-b),expected.sites);
      verify('frameMs',o.release-start-expected.earliest);
      verify('frameMs',o.latest-start-expected.latest);
      assert.equal(o.reason,reason[expected.status]);
      if(expected.capture==null)assert.equal(o.start,null);
      else verify('frameMs',o.start-start-expected.capture);
      assert.equal(o.transfers.length,expected.transfers.length);
      for(const [k,t] of o.transfers.entries()){
        const [a,b,site]=expected.transfers[k];
        verify('transferMs',t.start-start-a);verify('transferMs',t.end-start-b);
        assert.equal(t.station,targets[site].id);
        verify('bytes',t.bytes-(b-a)*2000);
      }
      if(expected.status==='delivered')verify('transferMs',o.arrival-start-expected.transfers.at(-1)[1]);
      else assert.equal(o.arrival,null);
    }
    for(const key of ['images','delivered'])assert.equal(stats[key],network.summary[key]);
    verify('bytes',stats.bytes-network.summary.bytes);
    for(const key of ['deliveredPct','capturedPct'])verify('areaPct',stats[key]-network.summary[key]);
    summary.network=stats;

    // Hold the nominal orbit before its impulses. Compare all 36 SI
    // covariance entries against independently differenced Orekit trials.
    const control=structuredClone(records[0]);delete control[16].sequence;
    const u=reference.uncertainty,f=control[16].forces;
    const initial=idealState(attachTrajectory(control),start);
    const sigma=orbitUncertainty(initial,start,start+1000*u.seconds,{...f,sigmaPositionM:u.sigmaM,sigmaVelocityMps:u.sigmaMps});
    for(let i=0;i<6;i++)for(let j=0;j<6;j++){
      verify('covariance',(sigma.covariance[i][j]-u.matrix[i][j])/Math.sqrt(u.matrix[i][i]*u.matrix[j][j]));
    }
    summary.positionRmsM=sigma.positionRmsM;
    summary.referencePositionRmsM=Math.sqrt(u.matrix.slice(0,3).reduce((s,r,i)=>s+r[i],0));
    // Removing environment rows must not produce a spurious extrapolated orbit.
    const cutoff=start+86400000;
    f.eop=f.eop.filter(row=>row[0]<=start);
    assert.equal(idealState(attachTrajectory(control),cutoff),null);
    assert.throws(()=>orbitUncertainty(initial,start,cutoff,f),/pinned environment/);
    return summary;
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  console.log(JSON.stringify(compareFleet(),null,2));
}
