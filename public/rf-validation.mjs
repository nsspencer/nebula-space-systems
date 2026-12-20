import {createVehicle} from './vehicles.mjs';
import {downlinkReader,inspectPass} from './studio-link-pass.mjs';
import {normalizeLink} from './studio-link-budget.mjs';
import {normalizeSpectrum,spectrumAxis,spectrumRow} from './rf-spectrum.mjs';
import {createScenario,exportScenario,importScenario} from './scenarios.mjs';
import {defineChain} from './studio-chains.mjs';
import {newEngine} from './lab-engine.mjs';

// The browser reconstructs the trajectory and budget from authored inputs.
// All expected values come from the independent Python fixture.
export function validateRF(reference,lib,stepSeconds=30){
  const {epoch:start,end,station,craft,profile,samples,detuned}=reference;
  if(!Number.isFinite(stepSeconds)||stepSeconds<.1||stepSeconds>60)throw Error('Choose a search step between 0.1 and 60 seconds.');
  if(samples.length!==19||!detuned||reference.qualified.length!==2)throw Error('The RF reference is incomplete.');
  const context={record:createVehicle(craft,lib),station,start,end,uplink:true,lib};
  const rows=[],byName=new Map();
  function compare(name,unit,limit,a,b){
    if(!byName.has(name)){
      const rec={name,unit,limit,count:0,failed:0,worst:0};
      rows.push(rec);byName.set(name,rec);
    }
    const rec=byName.get(name);
    rec.count++;
    if(b===null||typeof b==='boolean'){
      if(a!==b)rec.failed++;
    }else if(!Number.isFinite(a)||!Number.isFinite(b))rec.failed++;
    else{
      const delta=Math.abs(a-b);
      rec.worst=Math.max(rec.worst,delta);
      if(delta>limit)rec.failed++;
    }
  }
  const exact=(a,b)=>compare('States and counts','exact',0,a,b);
  const specs={
    rangeKm:['Slant range','mm',50,1e6],radialKmS:['Range rate','mm/s',1,1e6],
    delayS:['Light time','ps',1000,1e12],elevation:['Elevation','°',1e-5],
    dopplerHz:['Doppler','Hz',.01],noiseK:['System temperature','K',1e-9],
    rxGainDbi:['Receive gain','dB',1e-5],powerDbw:['Received power','dB',1e-5],
    sinrDb:['In-band C/(N+I)','dB',1e-5],marginDb:['Service margin','dB',1e-5]
  };
  const signals=[normalizeLink(profile),normalizeLink({...profile,rxMHz:profile.rxMHz+1})];
  for(const [index,p] of signals.entries()){
    const read=downlinkReader(p,context);
    const cfg=normalizeSpectrum({id:'bench',centerMHz:p.rxMHz,spanMHz:p.bandwidthMHz,rbwKHz:4.25,filter:'band',units:'dBW'});
    const axis=spectrumAxis(cfg);
    for(const {ms,binsDbw,...truth} of index?[detuned]:samples){
      const t=start+ms,r=read(t);
      if(!r||binsDbw.length!==16)throw Error('Missing reference state or spectrum.');
      for(const [field,b] of Object.entries(truth)){
        const a=r[field];
        if(b==null||typeof b==='boolean'||field==='qualified'){exact(a,b);continue;}
        const [label,unit,limit,k=1]=specs[field]??['Other budget terms','dB',1e-5];
        compare(label,unit,limit,Number.isFinite(a)?a*k:a,b*k);
      }
      const s=spectrumRow(cfg,axis,[p],[r],t);
      exact(s.values.length,binsDbw.length);
      for(const [i,value] of binsDbw.entries())compare('Spectrum bins','dB',.0002,s.values[i],value);
      compare('Integrated spectrum','dB',1e-5,s.integratedDbm-30,truth.totalInputDbw);
    }
  }
  function edges(name,computed,expected){
    exact(computed.length,expected.length);
    for(const [i,[a,b]] of expected.entries()){
      compare(name,'ms',1.5,computed[i]?.start-start,a);
      compare(name,'ms',1.5,computed[i]?.end-start,b);
    }
  }
  const pass=inspectPass(profile,context);
  const usable=pass.rows.filter(r=>r.qualified);
  edges('Line of sight',pass.access,reference.lineOfSight);
  edges('Receiver service',usable,reference.qualified);
  compare('Outage duration','ms',0,usable[1]?.start-usable[0]?.end,120);
  exact(pass.volumeMB,0);
  const absent=inspectPass(signals[1],context);
  exact(absent.usableS,0);
  exact(absent.rows.every(r=>r.passbandDbw==null&&r.mode==null),true);
  edges('Detuned visibility',absent.access,reference.lineOfSight);

  const project=createScenario({start,end,records:[context.record],targets:[station]});
  const chain=defineChain(project,{name:'Calibration uplink',mode:'adaptive',
    paths:[{nodes:['point:'+station.id,'sat:'+craft.id],legs:[{profile}]}]});
  project.lab=chain.lab;
  const fresh=importScenario(exportScenario(project,{includePrivate:true}));
  const windows=newEngine(lib).run(fresh,{id:chain.id,mode:'routes',stepSeconds}).yes;
  edges('Workbench service',windows,reference.qualified);
  compare('Outage duration','ms',0,windows[1]?.start-windows[0]?.end,120);
  return {stepSeconds,rows,checks:rows.reduce((s,r)=>s+r.count,0),failed:rows.reduce((s,r)=>s+r.failed,0)};
}
