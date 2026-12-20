// These checks run inside an isolated module worker. No scenario state or credentials cross into it.
// Expected values are frozen independent products. Archived software errors are separate replay measurements.
import {normalizeForces,PRECISE_FORCES,temeToItrf,temeToEarthFixed,orbitUncertainty} from './forces.mjs';
import {inertialPV} from './studio-frames.mjs';
import {satelliteRecord,stateAt} from './astro.mjs';
import {createVehicle} from './vehicles.mjs';
import {createScenario,exportScenario,importScenario} from './scenarios.mjs';
import {newEngine} from './lab-engine.mjs';
import {coverageInputs} from './definitions.mjs';
import {computeCoverage,coverageDiagnostics,qualifiedContacts} from './coverage.mjs';
import {withStudyArcs,attachTrajectory,idealState} from './trajectory.mjs';
import {computeOrbitAnalysis} from './orbit-analysis.mjs';
import {solveLabTrade} from './lab-trade.mjs';
import {downlinkReader,inspectPass} from './studio-link-pass.mjs';
import {normalizeLink,linkCalculator} from './studio-link-budget.mjs';
import {gasSpecific,cloudCoefficient} from './rf-environment.mjs';
import {normalizeSpectrum,spectrumAxis,spectrumRow} from './rf-spectrum.mjs';
import {defineChain} from './studio-chains.mjs';

const ok=(value,msg)=>{if(!value)throw Error(msg);};
const utc=t=>new Date(t).toISOString();
const xyz=v=>[v.x,v.y,v.z], pv=s=>[...xyz(s.position),...xyz(s.velocity)];
const toSI=x=>Number.isFinite(x)?x*1000:NaN;
const meters=s=>pv(s).map(toSI);
const pos=([x,y,z])=>({x,y,z});
const state=([x,y,z,u,v,w])=>({position:pos([x,y,z]),velocity:pos([u,v,w])});
const norm=(a,b)=>Math.hypot(...a.map((v,j)=>v-b[j]));
const project=p=>importScenario(JSON.stringify(p));

// A row always represents one physical unit and one kind of error. Invalid
// numbers, missing states or changes in event topology cannot be zero error.
function collector(suite){
  const rows=new Map();
  function check(key,title,unit,limit,kind='model',signed=false){
    const id=suite+'.'+key;
    if(rows.has(id))throw Error('Duplicate metric '+id);
    const row={id,suite,title,unit,limit,kind,count:0,peak:0,rms:0,worst:null,points:[]};
    if(signed)row.signed=true;
    rows.set(id,row);
    return (label,actual,expected)=>{
      let delta;
      if(kind==='exact'){
        ok(actual!==undefined&&expected!==undefined,'Missing '+title+' · '+label);
        delta=actual===expected?0:1;
      }else if(Array.isArray(actual)&&Array.isArray(expected)){
        ok(actual.length>0&&actual.length===expected.length&&actual.every(Number.isFinite)&&expected.every(Number.isFinite),
          'Invalid vector for '+title+' · '+label);
        delta=norm(actual,expected);
      }else{
        ok(Number.isFinite(actual)&&Number.isFinite(expected),'Missing or non-finite '+title+' · '+label);
        delta=Math.abs(actual-expected);
      }
      ok(Number.isFinite(delta),'Non-finite residual');
      const point=[label,actual,expected,delta];
      if(!row.count||delta>row.peak){row.peak=delta;row.worst=point;}
      row.points.push(point);
      row.count++;
      row.rms+=delta*delta;
    };
  }
  const exact=check('shape','Counts, identity and states','match',0,'exact');
  function edges(test,label,actual,reference,start=0,scale=1){
    exact(label+' · interval count',actual.length,reference.length);
    reference.forEach(([a,b],i)=>{
      const interval=actual[i];
      test(label+' · '+(i+1)+' in',interval?.start-start,a*scale);
      test(label+' · '+(i+1)+' out',interval?.end-start,b*scale);
    });
  }
  function finish(){
    for(const row of rows.values()){
      ok(row.count>0,'No evidence for '+row.title);
      row.rms=Math.sqrt(row.rms/row.count);
      const sorted=row.points.map(p=>p[3]).sort((a,b)=>a-b),i=Math.floor(row.count/2);
      row.median=row.count%2?sorted[i]:(sorted[i-1]+sorted[i])/2;
    }
    return [...rows.values()];
  }
  return {check,edges,exact,finish};
}

function frames({check,exact},{frames:ref}){
  const delta=check('position','Position norm','m',1e-5),rate=check('velocity','Velocity norm','m/s',1e-6);
  const p=ref.state.slice(0,3),v=ref.state.slice(3);
  exact('ERFA reference dates',ref.cases.length,6);
  for(const {time,eop,states} of ref.cases){
    const f=normalizeForces({...PRECISE_FORCES,eop});
    const gcrf=inertialPV('GCRF',time,p,v).flat();
    const samples={gcrf,eme:inertialPV('EME2000',time,p,v).flat(),
      itrf:pv(temeToItrf(state(ref.state),time,f)),combined:pv(temeToItrf(state(gcrf),time,f)),
      nominal:pv(temeToItrf(state(ref.state),time))};
    for(const [key,actual] of Object.entries(samples)){
      const expected=states[key],label=utc(time)+' · '+key;
      const si=(a,i)=>a.slice(i,i+3).map(toSI);
      delta(label,si(actual,0),si(expected,0));
      rate(label,si(actual,3),si(expected,3));
    }
  }
}

function geometry(c,d,lib,astro){
  const {check,exact,edges}=c,ref=d.standard;
  const epoch=Date.UTC(2026,2,20,12);
  const omm=createVehicle({kind:'omm',name:'Synthetic OMM',source:JSON.stringify({EPOCH:utc(epoch),
    MEAN_MOTION:15.5,ECCENTRICITY:.0001,INCLINATION:51.6,RA_OF_ASC_NODE:50,ARG_OF_PERICENTER:0,MEAN_ANOMALY:70})},lib);
  const sgp4=computeOrbitAnalysis(omm,{latitude:38,longitude:-77},epoch,0,lib);
  check('sgp4','SGP4 · time in full shadow','s',.05)('24 h from '+utc(epoch),sgp4.eclipseMs/1000,ref.sgp4ShadowS);
  const p=check('position','Orbit · position','m',.001),v=check('velocity','Orbit · velocity','m/s',1e-6);
  const window=check('window','Access edges','ms',1.1);
  const engine=newEngine(lib,astro);
  for(const [key,name] of [['blue','Blue-Ridge'],['coastal','Coastal-link']]){
    const proj=project(d.designs[name]),orbit=satelliteRecord(proj.records[0],lib),truth=ref[key];
    const report=title=>engine.run(proj,{id:proj.lab.reports.find(r=>r.name===title).id});
    exact(name+' · orbit sample count',truth.pv.length,97);
    for(const [t,...sample] of truth.pv){
      const label=name+' · '+utc(t),actual=meters(stateAt(orbit,t,lib));
      p(label,actual.slice(0,3),sample.slice(0,3).map(toSI));
      v(label,actual.slice(3),sample.slice(3).map(toSI));
    }
    const first=key==='blue';
    const q=report(first?'Station geometry':'In-pass closing rate'),samples=first?truth.geometry:truth.samples;
    const range=first&&check('range','Station slant range','m',.02);
    const speed=check(key+'Speed',first?'Line-of-sight rate':'Closing speed','m/s',.0002);
    const elevation=first&&check('elevation','Station elevation','°',.000002);
    exact(name+' · report samples',q.times.length,samples.length);
    for(const [i,[t,x,y,z]] of samples.entries()){
      const label=name+' · '+utc(t);
      exact(label+' · timestamp',q.times[i],t);
      const values=q.series.map(s=>s.values[i]);
      ok(values.every(Number.isFinite),'Missing report value');
      if(first){range(label,values[0]*1000,x*1000);elevation(label,values[2],z);}
      speed(label,1000*values[first?1:0],1000*(first?y:x));
    }
    if(first){
      edges(window,'Dulles · access',q.passes,truth.access.map(([a,b])=>[a-proj.start,b-proj.start]),proj.start);
      const lighting=report('Kestrel lighting');
      const transitions=check('light','Sunlight and shadow edges','ms',10);
      exact('Lighting phases',lighting.series.length,3);
      for(const s of lighting.series){
        const op=proj.lab.nodes.find(n=>n.id===s.id).op;
        edges(transitions,'Dulles · '+op,s.intervals,truth.lighting[op].map(([a,b])=>[a-proj.start,b-proj.start]),proj.start);
      }
    }else{
      const approach=report('Approach contacts').series[0];
      edges(window,'Hampton · approach',approach.intervals,truth.approach.map(([a,b])=>[a-proj.start,b-proj.start]),proj.start);
    }
  }
}

function mapping({check,exact,edges},d,lib,astro){
  const p=project(d.designs['Atlantic-imaging']),input=coverageInputs(p),r=d.standard.atlantic;
  const sampled=computeCoverage(input,lib);
  const refined=computeCoverage({...input,grid:{...input.grid,mode:'refined'},sensitivity:false},lib);
  const edge=check('edges','Refined contact edges','ms',1.1),gaps=check('gap','Longest gap','ms',1.1);
  const pct=check('coverage','Coverage by location','pp',1e-5);
  const weighted=check('weight','Area-weighted coverage','pp',1e-6);
  exact('Grid points',refined.cells.length,56);
  for(const [i,oracle] of r.refinedGrid.entries()){
    const cell=refined.cells[i],label=oracle.lat+'° / '+oracle.lon+'°';
    exact(label+' · latitude',cell.latitude,oracle.lat);
    exact(label+' · longitude',cell.longitude,oracle.lon);
    const spans=sampled.cells[i].intervals.map(({start,end})=>[start,end]);
    exact(label+' · sampled windows',JSON.stringify(spans),JSON.stringify(r.grid[i].access));
    edges(edge,label,cell.intervals,oracle.access.map(([a,b])=>[a-p.start,b-p.start]),p.start);
    gaps(label,cell.longestGapMs,oracle.longestGapS*1000);
    pct(label,cell.coveragePct,oracle.coveragePct);
  }
  weighted('Sampled',sampled.meanCoveragePct,r.weightedMeanPct);
  weighted('Refined',refined.meanCoveragePct,r.refinedWeightedMeanPct);
  const recipe=structuredClone(d.designs['Bergen-recipe']);
  recipe.metrics.push({node:recipe.metrics[0].node,stat:'count'});
  const cases=solveLabTrade(project(d.designs['Coast-watch']),recipe,lib,astro);
  exact('Designs',cases.rows.length,9);
  const duration=check('duration','Bergen trade · contact duration','ms',5);
  for(const row of cases.rows){
    const ref=d.standard.coast.cases[row.index],label='Case '+(row.index+1);
    exact(label+' · altitude',row.parameters.p1,ref.altitudeKm);
    exact(label+' · mask',row.parameters.p0,ref.maskDeg);
    exact(label+' · pass count',row.m1,ref.count);
    duration(label,row.m0*1000,ref.durationS*1000);
  }
}

// Independent ITU-Rpy 0.4.0 fixture values from tests/rf-environment.test.mjs.
function atmosphere({check,exact}){
  const dry=check('gas','Gas absorption','dB/km',1e-12);
  const water=check('liquid','Cloud coefficient','dB·m³/(km·g)',1e-12);
  const rain=check('rain','Rain loss','dB',1e-6);
  const scint=check('scintillation','Scintillation loss','dB',1e-6);
  for(const [f,y] of [[1,.005360559560403725],[2.2,.0069395638179130335],[8.2,.011467855490498556],
    [22.23508,.19334899562460917],[45,.19075427587611654],[60,14.65535009970531],[77,.3440937044517324],
    [118.75,1.943567358635912],[150,1.1141509949750141],[183.31,28.260527006798377],[325.12,38.22861258746157]]){
    dry(f+' GHz',gasSpecific(f,1003.25,7.5,288.15),y);
  }
  for(const [f,y] of [[1,.0008687600507839078],[8.2,.05790840546138946],[20,.33133039597737696],
    [76,3.252913764182012],[150,7.484257805609847]])water(f+' GHz',cloudCoefficient(f),y);
  const read=linkCalculator({service:'passive',minSnrDb:-100,txPowerW:20,signalWidthMHz:.02,frequencyMHz:18000,
    rainHeightKm:4.812666666666668,txPol:'rhcp',rxPol:'rhcp',
    rfEnvironment:{rain:true,rainPercent:.1,scintillation:true,nWet:27.897666666666712}});
  const ray={time:0,elevation:45,rangeKm:1300,groundAz:75,latitudeDeg:38,heightKm:.25,radialKmS:0,txAz:0,rxAz:0,txOff:0,rxOff:0};
  for(const [elevation,r,s] of [[6,17.591549617039206,2.5031833438916524],[35,6.1667468659043045,.3223912294563122],
    [75,5.404664854233145,.17172967056380029]]){
    const sample=read({...ray,elevation});
    rain(elevation+'°',sample.rainDb,r);
    scint(elevation+'°',sample.scintillationDb,s);
  }
  exact('Above the rain layer',read({...ray,heightKm:5}).rainDb,0);
}

function radio({check,exact,edges},{radio:ref},lib){
  const {epoch:start,end,station,craft,profile,samples,detuned}=ref;
  const context={record:createVehicle(craft,lib),station,start,end,uplink:true,lib};
  const bins=check('bins','Band power per frequency bin','dBW',.0002);
  const power=check('integral','Integrated spectrum','dBW',1e-5);
  const fields={rangeKm:['Slant range','mm',50,1e6],radialKmS:['Range rate','mm/s',1,1e6],
    delayS:['Light time','ps',1000,1e12],elevation:['Elevation','°',1e-5],
    dopplerHz:['Doppler','Hz',.01],noiseK:['System temperature','K',1e-9],
    rxGainDbi:['Receive gain','dBi'],powerDbw:['Received power','dBW'],
    sinrDb:['In-band C/(N+I)','dB'],marginDb:['Service margin','dB']};
  const stages=new Map(),signals=[normalizeLink(profile),normalizeLink({...profile,rxMHz:profile.rxMHz+1})];
  for(const [i,p] of signals.entries()){
    const read=downlinkReader(p,context);
    const cfg=normalizeSpectrum({id:'bench',centerMHz:p.rxMHz,spanMHz:p.bandwidthMHz,rbwKHz:4.25,filter:'band',units:'dBW'});
    const axis=spectrumAxis(cfg);
    for(const {ms,binsDbw,...truth} of i?[detuned]:samples){
      const t=start+ms,r=read(t),label=utc(t)+(i?' · detuned':'');
      ok(r,'Missing radio state');
      for(const [field,b] of Object.entries(truth)){
        const a=r[field];
        if(b==null||typeof b==='boolean'||field==='qualified'){exact(label+' · '+field,a,b);continue;}
        const [title,unit,limit=1e-5,k=1]=fields[field]??[field,
          field.endsWith('Dbw')?'dBW':field==='cn0'||field==='cin0'?'dB-Hz':field.endsWith('Dbi')?'dBi':field==='gainToTempDbK'?'dB/K':'dB'];
        if(!stages.has(field))stages.set(field,check(field,title,unit,limit));
        ok(Number.isFinite(a),'Missing '+field);
        stages.get(field)(label,a*k,b*k);
      }
      const s=spectrumRow(cfg,axis,[p],[r],t);
      exact(label+' · spectrum bin count',s.values.length,binsDbw.length);
      for(const [j,value] of binsDbw.entries())bins(label+' · bin '+(j+1),s.values[j],value);
      power(label,s.integratedDbm-30,truth.totalInputDbw);
    }
  }
  const vis=check('vis','Line of sight','ms',1.5);
  const service=check('service','Receiver service edges','ms',1.5);
  const workbench=check('workbench','Workbench service edges','ms',1.5);
  const pass=inspectPass(profile,context);
  const usable=pass.rows.filter(r=>r.qualified);
  edges(vis,'Tuned',pass.access,ref.lineOfSight,start);
  edges(service,'Pass',usable,ref.qualified,start);
  exact('Pass outage · ms',usable[1]?.start-usable[0]?.end,120);
  const absent=inspectPass(signals[1],context);
  exact('Seconds tuned out',absent.usableS,0);
  exact('No decoded mode',absent.rows.every(r=>r.passbandDbw==null&&r.mode==null),true);
  edges(vis,'Detuned',absent.access,ref.lineOfSight,start);
  const proj=createScenario({start,end,records:[context.record],targets:[station]});
  const chain=defineChain(proj,{name:'Calibration uplink',mode:'adaptive',
    paths:[{nodes:['point:'+station.id,'sat:'+craft.id],legs:[{profile}]}]});
  proj.lab=chain.lab;
  const fresh=importScenario(exportScenario(proj,{includePrivate:true}));
  const windows=newEngine(lib).run(fresh,{id:chain.id,mode:'routes',stepSeconds:30}).yes;
  edges(workbench,'Route',windows,ref.qualified,start);
  exact('Workbench outage · ms',windows[1]?.start-windows[0]?.end,120);
}

function forces({check,exact},{advanced:ref,cases},lib,astro,progress){
  const epoch=Date.parse(cases.epoch);
  const control=check('control','Gravity controls · TEME','m',.002);
  const displacement=check('displacement','Perturbed position · TEME','m',.025);
  const speed=check('rate','Velocity · TEME','mm/s',.03);
  const fixed=check('fixed','Position · Earth-fixed','m',.13);
  const frame=check('frame','Pure frame position','m',.12);
  const rate=check('frameRate','Pure frame rate','mm/s',.04);
  exact('Orekit force cases',cases.runs.length,19);
  for(const [index,run] of cases.runs.entries()){
    const {id,orbit,hours,forces:on,gravity}=run;
    progress(id,index,cases.runs.length);
    const f={...cases.spacecraft,gravity};
    for(const name of ['sun','moon','drag','srp'])f[name]=on.includes(name);
    if(f.drag)f.weather=ref.environment.weather;
    if(on.includes('eop'))f.eop=ref.environment.eop;
    if(run.extrapolateDrag!==undefined)f.extrapolateDrag=run.extrapolateDrag;
    const record=createVehicle({kind:'ideal',id:'3000000151',name:id,epoch,propagator:'advanced',definition:cases.orbits[orbit],forces:f},lib);
    const sat=satelliteRecord(record,lib);
    exact(id+' · number of epochs',ref.runs[id].length,hours*4+1);
    for(const [j,[seconds,...sample]] of ref.runs[id].entries()){
      ok(seconds===j*cases.sampleSeconds,'Reference timestamp mismatch');
      const t=epoch+seconds*1000,label=id+' · '+utc(t);
      const s=stateAt(sat,t,lib),actual=meters(s);
      const position=id==='control'||id.startsWith('field-')?control:displacement;
      position(label,actual.slice(0,3),sample.slice(0,3));
      speed(label,actual.slice(3).map(toSI),sample.slice(3,6).map(toSI));
      if(f.eop){
        const transform=q=>meters(temeToEarthFixed(q,t,record[16].forces,lib));
        const pure=transform(state(sample.slice(0,6).map(x=>x/1000)));
        frame(label,pure.slice(0,3),sample.slice(6,9));
        rate(label,pure.slice(3).map(toSI),sample.slice(9,12).map(toSI));
        fixed(label,transform(s).slice(0,3),sample.slice(6,9));
      }
    }
  }
}

// The fleet state comparison, instrument visibility and file ledger share one fixed input scenario.
function fleet({check,exact,edges},{mission,fleet:ref,operations:net},lib,astro,progress){
  const proj=project(mission),{start,records,targets}=proj;
  exact('Fleet size',records.length,3);
  exact('Epoch',start,Date.parse(ref.epoch));
  progress('Scheduling two days',0,5);
  const product=computeCoverage(coverageInputs(proj),lib);
  const epochs=check('burnTime','Maneuver epoch','s',1e-5);
  const burn=check('burn','Maneuver ΔV','m/s',1e-6);
  const fuel=check('fuel','Remaining propellant','kg',1e-6);
  const stations=check('station','Station access edges','ms',1.5);
  const graze=check('grazing','Near-tangent access edges','ms',2);
  const camera=check('camera','Camera footprint edges','ms',1.5);
  const light=check('sunlight','Daylight footprint edges','ms',1.5);
  const union=check('union','Fleet union edges','ms',1.5);
  const area=check('area','Area-weighted fractions','pp',1e-8);
  const vectors=['GCRF','ITRF'].flatMap(frame=>[
    check(frame+'P',frame+' position','m',.02),
    check(frame+'V',frame+' velocity','m/s',.00002)
  ]);
  for(const [i,truth] of ref.fleet.entries()){
    const r=records[i],id=r[0],name=r[1],orbit=attachTrajectory(r),f=r[16].forces;
    progress(name,i+1,5);
    exact(name+' · burns',orbit.mission.segments.length,truth.burns.length);
    orbit.mission.segments.forEach((b,j)=>{
      const label=name+' · burn '+(j+1),expected=truth.burns[j];
      epochs(label,(b.end-start)/1000,expected.t);
      burn(label,b.deltaVMps,expected.dv);
      fuel(label,b.propellantKg,expected.fuel);
    });
    for(const [seconds,...expected] of truth.states){
      const t=start+seconds*1000,s=orbit.mission.propagate(t);
      const gcrf=inertialPV('GCRF',t,xyz(s.position),xyz(s.velocity),false).flat().map(toSI);
      const actual=[...gcrf,...meters(temeToEarthFixed(s,t,f,lib))];
      vectors.forEach((write,j)=>write(name+' · '+utc(t),actual.slice(j*3,j*3+3),expected.slice(j*3,j*3+3)));
    }
    for(const [j,terminal] of truth.terminals.entries()){
      const station=targets[j],label=name+' · '+station.label;
      const raw=product.delivery.contacts.filter(c=>c.satId===id&&c.station===station.id);
      edges(stations,label,raw,terminal.intervals,start,1000);
      const {edges:limits,mask,time}=terminal.grazing,begin=start+Math.round(1000*time)-15000;
      const access=angle=>computeOrbitAnalysis(r,station,begin,angle,lib,begin+30000).access;
      edges(graze,label,access(mask),[limits],start,1000);
      exact(label+' · above peak',access(mask+.0002).length,0);
    }
    for(const [j,point] of truth.cells.entries()){
      const cell=product.cells[j],a=cell.assetContacts.find(o=>o.id===id);
      const label=name+' · '+point.latitude+'° / '+point.longitude+'°';
      exact(label+' · location',cell.latitude===point.latitude&&cell.longitude===point.longitude,true);
      edges(camera,label,a.attitude,point.unfiltered??[],start,1000);
      edges(light,label,a.intervals,point.intervals,start,1000);
      for(const [enter,leave] of point.unfiltered??[]){
        const t=(enter+leave)/2;
        if(point.intervals.some(([l,h])=>l<=t&&t<h))continue;
        const why=coverageDiagnostics(cell,product.settings,start+Math.round(t*1000),product.satellites);
        exact(label+' · excluded',why.rows.find(m=>m.recordId===id).status,'Target lighting');
      }
    }
  }
  let covered=0,total=0;
  exact('Grid centers',product.cells.length,ref.merged.length);
  for(const [i,c] of product.cells.entries()){
    const label='Grid center '+(i+1);
    edges(union,label,c.intervals,ref.merged[i].windows,start,1000);
    exact(label+' · overlap',qualifiedContacts(c.assetContacts,{...product.settings,requiredCount:2}).length,0);
    if(c.intervals.length)covered+=c.areaKm2;
    total+=c.areaKm2;
  }
  area('Opportunities',100*covered/total,ref.areaPct);
  const frames=check('image','Capture timing','ms',1);
  const network=check('transfer','Transfer edges and arrival','ms',1);
  const size=check('bytes','Transfer volume','bytes',2000);
  const {observations,stats}=product.delivery;
  exact('Image opportunities',observations.length,net.rows.length);
  const reasons={delivered:null,busy:'Vehicle busy',slew:'Slew or settling time',partial:'Contact after deadline',no_capacity:'Vehicle busy'};
  for(const [i,o] of observations.entries()){
    const label='Image '+(i+1),expected=net.rows[i];
    exact(label+' · vehicle',o.satId,records[expected.bus][0]);
    exact(label+' · cells',o.locations.slice().sort((a,b)=>a-b).join(),expected.sites.join());
    frames(label+' · earliest',o.release-start,expected.earliest);
    frames(label+' · latest',o.latest-start,expected.latest);
    exact(label+' · status',o.reason,reasons[expected.status]);
    if(expected.capture==null)exact(label+' · no capture',o.start,null);
    else frames(label+' · capture',o.start-start,expected.capture);
    exact(label+' · transfers',o.transfers.length,expected.transfers.length);
    for(const [k,t] of o.transfers.entries()){
      const [a,b,site]=expected.transfers[k],key=label+' / '+(k+1);
      network(key+' in',t.start-start,a);network(key+' out',t.end-start,b);
      exact(key+' · station',t.station,targets[site].id);
      size(key,t.bytes,(b-a)*2000);
    }
    if(expected.status==='delivered')network(label+' · receipt',o.arrival-start,expected.transfers.at(-1)[1]);
    else exact(label+' · no arrival',o.arrival,null);
  }
  for(const key of ['images','delivered'])exact(key,stats[key],net.summary[key]);
  size('Total',stats.bytes,net.summary.bytes);
  for(const key of ['deliveredPct','capturedPct'])area(key,stats[key],net.summary[key]);

  progress('Position covariance',4,5);
  const control=structuredClone(records[0]);delete control[16].sequence;
  const u=ref.uncertainty,f=control[16].forces;
  const initial=idealState(attachTrajectory(control),start);
  const sigma=orbitUncertainty(initial,start,start+1000*u.seconds,{...f,sigmaPositionM:u.sigmaM,sigmaVelocityMps:u.sigmaMps});
  const matrix=check('covariance','Covariance · normalized entries','1',1e-5);
  for(let i=0;i<6;i++)for(let j=0;j<6;j++){
    const scale=Math.sqrt(u.matrix[i][i]*u.matrix[j][j]);
    matrix('P['+(i+1)+', '+(j+1)+']',sigma.covariance[i][j]/scale,u.matrix[i][j]/scale);
  }
}

// The reference, never the tested vehicle, defines radial, transverse and
// normal. In rotating axes, pass the inertial velocity expressed in that basis.
export function signedRTN(actual,reference,velocity){
  const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
  const unit=v=>{const n=Math.hypot(...v);ok(n>0&&Number.isFinite(n),'Undefined RTN basis');return v.map(x=>x/n);};
  const r=unit(reference),n=unit(cross(reference,velocity)),t=cross(n,r);
  return [r,t,n].map(axis=>axis.reduce((s,x,i)=>s+x*(actual[i]-reference[i]),0));
}
const signedLabels=['Signed radial','Signed transverse','Signed normal'];
const components=(check,day,limit,kind='model')=>signedLabels.map((name,i)=>
  check('day'+day+'rtn'+i,'Day '+day+' · '+name,'m',limit,kind,true));

function envelopes({check,exact},{accuracy:{policy,oracle}},lib,astro,progress){
  const date=Date.parse(policy.epoch),entries=Object.entries(policy.cases);
  const days=[1,3,7],metrics={};
  const seed=check('seed','Initial state · GCRF position','m',.1);
  const seedRate=check('seedRate','Initial state · GCRF velocity','mm/s',.1);
  const transform=check('transform','Pure GCRF to ITRF · position','m',.25);
  const oracleEvent=check('oracleEvent','Reference step effect · crossing','ms',.5);
  for(const day of days){
    const b=policy.budget[day];
    const metric=(key,name,unit,limit)=>check('day'+day+key,'Day '+day+' · '+name,unit,limit,'model',key==='crossing');
    metrics[day]={
      position:metric('position','GCRF position','m',b.positionM),
      velocity:metric('velocity','GCRF velocity','mm/s',b.velocityMmS),
      fixed:metric('fixed','ITRF position','m',b.fixedM),
      crossing:metric('crossing','Signed crossing delay','ms',b.crossingMs),
      refine:metric('refine','Solver refinement','m',b.refineM),
      oracle:metric('oracle','Reference step effect','m',b.oracleM),
      rtn:components(check,day,b.positionM)
    };
  }
  for(const [i,[key,definition]] of entries.entries()){
    progress(key,i,entries.length);
    const rows=oracle.runs[key],drag=policy.dragCases.includes(key);
    ok(rows?.length===4&&rows.every((v,j)=>v.day===[0,...days][j]),'Missing or unordered '+key+' horizon');
    const forces={...policy.common,...policy.spacecraft,drag,eop:oracle.environment.eop,
      ...(drag?{weather:oracle.environment.weather}:{})};
    function solver(profile){
      const record=createVehicle({kind:'ideal',id:'3000000153',name:key,epoch:date,propagator:'advanced',
        definition,forces:{...forces,...profile}},lib);
      const satellite=satelliteRecord(record,lib);
      return s=>{
        const time=date+1000*s,local=stateAt(satellite,time,lib);
        ok(local,'Missing state for '+key+' near '+utc(time));
        const [position,velocity]=inertialPV('GCRF',time,xyz(local.position),xyz(local.velocity),false);
        return {position:position.map(toSI),velocity:velocity.map(toSI),local};
      };
    }
    const at=solver(policy.ordinary),refined=solver(policy.refined);
    for(const {day,gcrf,itrf,event,comparisonM} of rows){
      const s=day*86400,t=date+s*1000,ref=gcrf.slice(0,3),v=gcrf.slice(3);
      const label=key+' · '+utc(t);
      const pure=inertialPV('GCRF',t,ref,v).flat().map(x=>x/1000);
      const fixed=local=>xyz(temeToItrf(local,t,forces,lib).position).map(toSI);
      transform(label,fixed(state(pure)),itrf.slice(0,3));
      if(!day){
        const start=at(0);
        seed(label,start.position,ref);
        seedRate(label,start.velocity.map(toSI),v.map(toSI));
        continue;
      }
      // Search the independent bracket directly. Never silently snap
      // missing or unmatched events to the reference timestamp.
      let [left,right]=event.bounds;
      ok(0<=left&&left<event.seconds&&event.seconds<=right&&right<=s,'Invalid crossing bracket '+label);
      const crossing=at(left).position[0]<=0&&at(right).position[0]>0;
      exact(label+' · increasing GCRF X crossing',crossing,true);
      ok(crossing,'Reference crossing absent for '+label);
      while(right-left>1e-6){
        const mid=(left+right)/2;
        if(at(mid).position[0]>0)right=mid;else left=mid;
      }
      const m=metrics[day],value=at(s);
      m.position(label,value.position,ref);
      m.velocity(label,value.velocity.map(toSI),v.map(toSI));
      m.fixed(label,fixed(value.local),itrf.slice(0,3));
      m.crossing(key+' · '+utc(date+1000*event.seconds),1000*((left+right)/2-event.seconds),0);
      m.refine(label,value.position,refined(s).position);
      m.oracle(label,comparisonM,0);
      oracleEvent(label,event.comparisonMs,0);
      signedRTN(value.position,ref,v).forEach((delta,j)=>m.rtn[j](label,delta,0));
    }
  }
}

const groupOf=source=>['science','sentinel','sentinel-2019'].includes(source)?'low':source;
function forecast({check,exact},{arcs},lib,astro,progress,group){
  const selected=arcs.filter(a=>groupOf(a.source)===group);
  const startCheck=check('initial','Seed closure','m',.001);
  const replay=check('drift','Change from stored residual norm','m',.05,'replay');
  const series=check('hourly','All forecast hours · 3D error','m',null,'measurement');
  const days=[1,3,7],measurements=days.map(n=>check('day'+n,'Day '+n+' · 3D error','m',null,'measurement'));
  const rtn=days.map(day=>components(check,day,null,'measurement'));
  for(const [i,{spec,truth,archived,maneuvers,rates}] of selected.entries()){
    const label=spec.name+' · '+utc(spec.epoch).slice(0,10)+(maneuvers.length?' · maneuver flags':'');
    progress(label,i,selected.length);
    const record=createVehicle(spec,lib),sat=satelliteRecord(record,lib);
    exact(label+' · hourly states',truth.length,169);
    for(const [h,expected] of truth.entries()){
      const ms=spec.epoch+h*3600000;
      const current=stateAt(sat,ms,lib);
      ok(current,'No state at '+utc(ms));
      const actual=xyz(temeToEarthFixed(current,ms,spec.forces,lib).position).map(toSI);
      if(h===0)startCheck(label,actual,expected);
      else{
        const point=label+' · +'+h+' h';
        series(point,actual,expected);
        const n=days.indexOf(h/24);
        if(n>=0){
          measurements[n](label,actual,expected);
          const [x,y]=expected,[u,v,w]=rates[n],spin=7.2921151467e-5;
          signedRTN(actual,expected,[u-spin*y,v+spin*x,w]).forEach((delta,k)=>rtn[n][k](label,delta,0));
        }
      }
      replay(label+' · +'+h+' h',norm(actual,expected),archived[h]);
    }
  }
}

async function systems({check,exact},d,lib){
  const {normalizeVehicleSystems,runVehicleSystems}=await import('./vehicle-systems-model.mjs');
  const start=Date.UTC(2026,8,15),proj={start,end:start+60000};
  const record=createVehicle({kind:'ideal',name:'Analytic control',perigeeKm:600,inclination:50,epoch:start,propagator:'two-body'},lib);
  const inputs={solarFlux:0,baseW:60,payloadW:0,heaterW:0,wheelIdleW:0,wheelPower:0,capacityWh:100,initialPct:80,
    dischargeEff:100,calendarFade:0,cycleFade:0,propulsion:'off',stepS:.5,sampleS:5};
  const run=settings=>runVehicleSystems(record,normalizeVehicleSystems(proj,{...inputs,...settings}),lib).rows;
  const coast=run({}),thrust=run({propulsion:'command',startBurnS:0,burnS:60,thrustN:2,ispS:300,dryKg:90,fuelKg:10,burnW:0});
  const control=run({law:'drift',gradient:'off',density:0,cpX:0,cpY:0,cpZ:0,errorX:0,errorY:0,errorZ:0,
    rateY:2,inertiaY:9,biasY:1000,stepS:.1,earthIR:0,busT:295,busC:36000,busHeat:100,
    busE:0,panelG:0,radiatorG:0,batteryG:0,batteryT:298,calendarFade:4});
  const power=check('energy','Constant load','Wh',1e-8);
  const thermal=check('thermal','Insulated bus heating','K',1e-7);
  const body=check('rotation','Principal-axis torque · Y rate','°/s',1e-8);
  const age=check('aging','Calendar capacity remaining','%',1e-8);
  const speed=check('dv','Ideal accumulated ΔV','m/s',1e-7);
  const mass=check('fuel','Propellant mass','kg',1e-8);
  exact('Power samples',coast.length,13);exact('Thrust samples',thrust.length,13);
  for(let i=0;i<13;i++){
    const t=i*5,label='+'+t+' s',flow=2*t/(300*9.80665);
    power(label,coast[i].energyWh,80-60*t/3600);
    thermal(label,control[i].busT,295+60*t/36000);
    body(label,control[i].rateY,2+.001*t/9*180/Math.PI);
    age(label,control[i].health,100-4*t/(365.25*86400));
    speed(label,thrust[i].deltaV,300*9.80665*Math.log(100/(100-flow)));
    mass(label,thrust[i].fuelKg,10-flow);
  }
}

export async function measureSuite(id,bundle,lib,astro,progress=()=>{}){
  const c=collector(id);
  const cases={frames,geometry,mapping,radio,atmosphere,forces,envelopes,fleet,systems,gnss:forecast,slr:forecast,low:forecast};
  if(!Object.hasOwn(cases,id))throw Error('Unknown benchmark');
  const evaluate=()=>cases[id](c,bundle,lib,astro,progress,id);
  if(id==='fleet')withStudyArcs(evaluate);else await evaluate();
  return c.finish();
}
