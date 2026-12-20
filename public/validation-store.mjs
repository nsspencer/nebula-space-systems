import {budgetWorker} from './compute-settings.mjs';
// Product-level checks only. No project snapshot is sent to a worker or saved here.
export const DIGEST='eb983867f90388b88c37d7d8291de474b64c30fe7e11feba90f5b7ef80078be8';
const prefix='of:validation:',autoKey=prefix+'auto:v1',saveKey=prefix+'settings:v1:'+DIGEST;
const own=(o,k)=>Object.hasOwn(o,k);
const fail=msg=>{throw Error(msg);};
const guard=(ok,msg)=>{if(!ok)fail(msg);};
const bench=(name,source,scope,limits,files,group='reference')=>({name,source,scope,limits,files,group});
const archive='Postprocessed positions. Signed samples are forecast minus reference, in reference RTN using nominal Earth spin. Ground truth may include later observations. Replay and flight accuracy are separate. No live catalog accuracy claim.';
const historic=['inputs/forecast-results.json','inputs/forecast-june.json','inputs/truth-june.json'];
export const suites={
  frames:bench('Reference frames','ERFA 2.0.1','Five transforms at six epochs, including EOP and velocity frame-rate terms.',
    'Checks a fixed state and pinned Earth orientation. A missing or inaccurate EOP input can dominate a real project.',['inputs/iau-frames.json'],'quick'),
  geometry:bench('Geometry and eclipses','Orekit 13.1.9','SGP4 eclipse time, Blue Ridge and coastal reports, two-body and J2 motion, station angle, closing speed, pass and lighting edges.',
    'Synthetic station and trajectory. Narrow events can be missed with different sampling.',['orekit-reference.json','inputs/Blue-Ridge.json','inputs/Coastal-link.json'],'quick'),
  radio:bench('Receiver and spectrum','Independent Python model','Synthetic beacon. Compare powered and detuned states, spectral bins, 120 ms gap, link and Workbench intervals.',
    'Ideal filters and direct paths. Hardware, interference and receiver scheduling need their own measurements.',['rf-reference.json'],'quick'),
  atmosphere:bench('RF path losses','ITU-Rpy 0.4.0','P.676 gas and P.840 cloud coefficients, P.618 rain and scintillation on three elevation angles.',
    'Selected homogeneous conditions. Cloud coefficients include the P.840-9 correction. Visualization weather does not supply RF inputs.',[],'quick'),
  systems:bench('Spacecraft subsystems','Analytic identities','Ideal 60 W discharge, linear ageing, insulated bus heating, constant torque, propellant usage and a 60 s, 2 N burn. Compare every five seconds.',
    'Analytic controls only. Coupled thermal effects, wheel dynamics and flight hardware require additional evidence.',[],'quick'),
  mapping:bench('Coverage and trades','Orekit 13.1.9','Atlantic grid of 56 locations, sampled and refined coverage, and nine Bergen altitude / elevation cases.',
    'Agreement on this grid does not establish grid convergence. Short contacts remain sensitive to step size.',['orekit-reference.json','inputs/Atlantic-imaging.json','inputs/Coast-watch.json','inputs/Bergen-recipe.json']),
  forces:bench('Advanced force model','Orekit 13.1.9','19 control and perturbation cases at 15-minute epochs. Includes gravity through degree 12, drag, Sun, Moon, SRP and EOP.',
    'Uses the original v2 settings, including an explicit high-altitude drag extrapolation control. Different force selections change the result.',['advanced-cases.json','advanced-reference.json']),
  envelopes:bench('Orbit accuracy by horizon','Orekit 13.1.9 · OF-ORBIT-1',
    'LEO, HEO, MEO and equatorial GEO at 1, 3 and 7 days. GCRF, ITRF, reference RTN and the latest increasing GCRF X crossing. Signed samples are Studio minus reference. Positive delay means late.',
    'One synthetic arc per regime, 12 × 12 gravity, pinned EOP, LEO drag only. Compare two step ceilings in both solvers. The separate annual controls resolve daily drag and eclipse transitions. Both synthetic orbits meet the 25 m check at one year. Flight errors can be much larger.',
    ['inputs/accuracy-policy.json','inputs/accuracy-reference.json','accuracy-orekit.py','advanced-orekit.py','inputs/egm96-12.txt']),
  fleet:bench('Fleet and delivery','Orekit 13.1.9 and independent Python scheduler','Three advanced spacecraft, six maneuvers, two stations, camera windows, covariance and the image-transfer ledger.',
    'One 48 h network with fixed power, rate and settling constraints. Its greedy scheduling policy may be suboptimal.',['../output/Tidewatch-fleet.json','fleet-reference.json','fleet-network.json']),
  gnss:bench('Navigation forecasts','Precise orbit products','35 GPS, Galileo and BeiDou starts. Earth-fixed positions at all 169 hourly instants per arc.',
    archive+' GNSS initial velocity uses 25 past samples. The seven-day sample maximum exceeds 570 m.',[...historic,'inputs/truth-gnss.json'],'historical'),
  slr:bench('Laser-ranging forecasts','LAGEOS and Etalon precise products','16 high-orbit starts. Fixed physical parameters. No tracking updates for seven days.',
    archive+' No operational drag or radiation coefficient fitting.',[...historic,'inputs/truth-slr.json'],'historical'),
  low:bench('Low-orbit forecasts','Swarm and Sentinel-1A precise products','15 starts including 2019, March 2024 and June 2024. All seven days at hourly epochs.',
    archive+' Swarm A reached 73.8 km. Atmospheric density, effective area and flagged Sentinel maneuvers affect the residuals.',
    [...historic,'inputs/truth-science.json','inputs/truth-sentinel.json','inputs/truth-sentinel-2019.json'],'historical')
};
export const all=Object.keys(suites);
// Pinned sample inventory for this release. A shortened replay must not pass just
// because the remaining values matched. Single-arc diagnostic tests call the
// solver directly, outside the production worker.
const perDay=(n,fields)=>Object.fromEntries([1,3,7].flatMap(day=>fields.map(key=>['day'+day+key,n])));
const components=['rtn0','rtn1','rtn2'];
const historySamples=n=>({shape:n,initial:n,drift:n*169,hourly:n*168,...perDay(n,['',...components])});
const inventory={
  frames:{shape:1,position:30,velocity:30},
  geometry:{shape:528,sgp4:1,position:194,velocity:194,window:20,range:347,blueSpeed:347,elevation:347,light:122,coastalSpeed:171},
  radio:{shape:103,bins:320,integral:20,rangeKm:20,delayS:20,radialKmS:20,elevation:20,dopplerHz:20,
    freeSpaceDb:20,clearDb:20,txGainDbi:20,rxGainDbi:20,polarizationDb:20,txDbw:20,backoffDb:20,eirpDbw:20,
    powerDbw:20,noiseK:20,noiseDbw:20,gainToTempDbK:20,cn0:20,cin0:20,totalInterferenceDbw:20,
    totalInputDbw:20,sensitivityDbw:20,overloadDb:20,passbandDbw:13,outputDbw:13,snrDb:13,sinrDb:13,
    marginDb:13,vis:4,service:4,workbench:4},
  atmosphere:{shape:1,gas:11,liquid:5,rain:3,scintillation:3},
  systems:{shape:2,energy:13,thermal:13,rotation:13,aging:13,dv:13,fuel:13},
  mapping:{shape:253,edges:642,gap:56,coverage:56,weight:2,duration:9},
  forces:{shape:20,control:485,displacement:2990,rate:3475,fixed:1640,frame:1640,frameRate:1640},
  envelopes:{shape:12,seed:4,seedRate:4,transform:16,oracleEvent:12,
    ...perDay(4,['position','velocity','fixed','crossing','refine','oracle',...components])},
  fleet:{shape:553,burnTime:9,burn:9,fuel:9,station:144,grazing:12,camera:228,sunlight:160,union:160,
    area:3,GCRFP:147,GCRFV:147,ITRFP:147,ITRFV:147,image:71,transfer:32,bytes:12,covariance:36},
  gnss:historySamples(35),slr:historySamples(16),low:historySamples(15)
};
export function checkInventory(suite,rows){
  const expected=Object.entries(inventory[suite]);
  guard(rows.length===expected.length,'Expected '+expected.length+' metrics, received '+rows.length+'.');
  for(const [field,n] of expected){
    const id=suite+'.'+field,r=rows.find(row=>row.id===id);
    guard(r?.suite===suite&&r.count===n&&r.points?.length===n,'Expected '+n+' samples for '+id+'.');
  }
}
export const presets={
  quick:all.filter(k=>suites[k].group==='quick'),
  reference:all.filter(k=>suites[k].group!=='historical'),
  historical:all.filter(k=>suites[k].group==='historical'),
  full:all
};
export const statusLabel={pass:'Pass',fail:'Outside limit',regression:'Regressed',missing:'Incomplete',observed:'Observed'};
export const defaults=()=>({version:1,reference:DIGEST,selected:[...presets.quick],limits:{},regress:true,allowancePct:5,
  auto:'off',minutes:60,keep:10,label:''});
export function settings(value){
  guard(value?.version===1&&value.reference===DIGEST,'Use a settings file for this reference version.');
  const {selected,limits,regress,allowancePct,minutes,auto,keep,label}=value;
  guard(Array.isArray(selected)&&selected.length&&selected.every(k=>all.includes(k))&&selected.length===new Set(selected).size,'Select one or more benchmark groups.');
  guard(limits&&typeof limits==='object'&&!Array.isArray(limits)&&Object.keys(limits).length<=250,'Check the metric limits.');
  for(const [key,v] of Object.entries(limits)){
    const [suite,field]=key.split('.');
    guard(all.includes(suite)&&field!=='shape'&&key===suite+'.'+field&&own(inventory[suite],field)&&Number.isFinite(v)&&v>=0&&v<1e20,'Invalid limit for '+key);
  }
  guard(typeof regress==='boolean'&&Number.isFinite(allowancePct)&&allowancePct>=0&&allowancePct<=1e6,'Choose a finite regression allowance from 0 to 1,000,000%.');
  guard(['off','open','repeat'].includes(auto)&&Number.isInteger(minutes)&&minutes>=5&&minutes<=10080,'Choose an interval between 5 and 10,080 whole minutes.');
  guard(Number.isInteger(keep)&&keep>=1&&keep<=30,'Choose between 1 and 30 saved runs.');
  guard(typeof label==='string'&&label.length<=80,'Run label may contain up to 80 characters.');
  return {version:1,reference:DIGEST,selected:all.filter(k=>selected.includes(k)),limits:{...limits},regress,allowancePct,minutes,auto,keep,label};
}

export function profileFile(config){return JSON.stringify({...settings(config),auto:'off'},null,2);}
export function importProfile(text){
  guard(text.length<=100000,'Choose a settings file under 100 kB.');
  return settings({...JSON.parse(text),auto:'off'});
}
export function score(run,policy,baseline){
  const rows=[],base=new Map();
  if(baseline&&baseline.id!==run.id&&baseline.reference===run.reference){
    for(const r of baseline.rows)base.set(r.id,r);
  }
  const state={pass:0,fail:0,regression:0,observed:0,missing:0};
  for(const row of run.rows){
    const {id,count,peak,kind}=row;
    const limit=kind==='exact'?0:(policy.limits[id]??row.limit);
    const candidate=base.get(id);
    const match=candidate&&candidate.count===count&&candidate.unit===row.unit&&candidate.kind===kind;
    const initial=match?candidate.peak:null;
    const delta=initial==null?null:peak-initial;
    // Additive fraction of solver tolerance handles near-zero residuals. For forecasts
    // without a specified absolute tolerance use the pinned peak as denominator.
    const allowance=initial==null?null:(row.limit||initial)*policy.allowancePct/100;
    const worse=allowance!==null&&delta>allowance;
    const invalid=!count||!Number.isFinite(peak)||!Number.isFinite(row.rms);
    const status=invalid?'missing':limit!==null&&peak>limit?'fail':policy.regress&&worse?'regression':limit===null?'observed':'pass';
    const over=limit==null?null:row.points?.reduce((n,p)=>n+(p[3]>limit),0)??
      (limit===row.original?.threshold?row.original.over:peak<=limit?0:null);
    rows.push({...row,threshold:limit,initial,delta,allowance,worse,status,over});state[status]++;
  }
  const completed=new Set(run.rows.map(r=>r.suite));
  const missing=run.selected.filter(k=>!completed.has(k));
  state.missing+=missing.length;
  const status=run.cancelled||run.errors.length||state.missing||!rows.length?'missing':
    state.fail?'fail':state.regression?'regression':state.pass?'pass':'observed';
  return {rows,state,missing,status,checks:run.rows.reduce((sum,r)=>sum+r.count,0),
    matched:rows.filter(r=>r.initial!=null).length};
}
export function summarize(run){
  return {...run,rows:run.rows.map(({points,...row})=>row)};
}
export function newRun(policy,origin,baseline=null){
  const config=settings(policy);
  return {id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),started:Date.now(),reference:DIGEST,
    origin,selected:config.selected,config,baselineId:baseline?.id??null,rows:[],errors:[],timings:{},sources:{}};
}

function dbRequest(id,value){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('of-independent-validation',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('runs');
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error('Validation storage busy'));
    request.onsuccess=()=>{
      const db=request.result;
      try{
        const read=value===undefined;
        const tx=db.transaction('runs',read?'readonly':'readwrite');
        const bucket=tx.objectStore('runs');
        const key=DIGEST+':'+id;
        const op=read?bucket.get(key):value===null?bucket.delete(key):bucket.put(value,key);
        tx.oncomplete=()=>{db.close();resolve(op.result);};
        tx.onabort=()=>{db.close();reject(tx.error);};
      }catch(error){db.close();reject(error);}
    };
  });
}

let service;
export function controller(ctx){
  if(service)return service;
  const listeners=new Set();
  let config=defaults(),history=[],baseline=null,job,latest,timer,persist,monitorCtx=ctx;
  let issue='',progress='',cancel,automaticStart=false;
  const read=()=>{
    try{
      const text=localStorage.getItem(saveKey);
      if(text)config=settings(JSON.parse(text));
    }catch{issue='Validation settings unavailable. Session defaults are active.';}
  };
  read();
  function emit(type){for(const listener of listeners)listener(type);}
  const ready=dbRequest('state').then(state=>{
    if(state?.reference===DIGEST){
      history=state.history;
      baseline=state.baseline;
    }
  }).catch(()=>{issue='Unable to read run history. This session can still run checks.';});
  function persistState(){
    const state={history,baseline,reference:DIGEST};
    persist=Promise.resolve(persist).then(()=>dbRequest('state',state)).catch(()=>{
      issue='Browser storage unavailable. Export this run before leaving.';emit('storage');
    });
    return persist;
  }
  function schedule(){
    clearTimeout(timer);
    if(config.auto!=='repeat')return;
    timer=setTimeout(()=>{
      if(!job&&!monitorCtx.root.hidden&&!document.hidden)start('Interval');
      else schedule();
    },config.minutes*60000);
  }
  async function start(origin='Manual'){
    await ready;
    if(job)return;
    const run=newRun(config,origin,baseline);
    const pinned=baseline;
    let worker;
    job=run;
    progress='Verifying frozen references…';
    clearTimeout(timer);emit('start');
    const finish=async error=>{
      if(job!==run||run.ended)return;
      if(error)run.errors.push({suite:'worker',message:error});
      worker?.terminate();cancel=null;
      run.ended=Date.now();
      run.elapsed=run.ended-run.started;
      const verdict=score(run,run.config,pinned);
      run.status=verdict.status;
      run.compared=verdict.matched;
      run.rows.forEach((row,i)=>{
        const {status,threshold,initial,over,delta,allowance}=verdict.rows[i];
        row.original={status,threshold,initial,over,delta,allowance};
      });
      if(!run.cancelled&&!run.errors.length&&!verdict.missing.length){
        // Retain complete samples for the latest run. History and pins are summaries.
        try{await dbRequest('latest',run);}
        catch{issue='Full samples are available in memory only. Export to preserve them.';}
      }
      latest=run;
      history=[summarize(run),...history].slice(0,config.keep);
      await persistState();
      progress='';job=null;
      schedule();emit('finish');
      if(origin!=='Manual'&&!monitorCtx.root.hidden){
        monitorCtx.say?.('Validation · '+statusLabel[run.status]+' · Analysis → Validation dashboard',!['pass','observed'].includes(run.status));
      }
    };
    cancel=()=>{if(!run.ended){run.cancelled=true;finish();}};
    try{
      worker=budgetWorker(new URL('./validation-worker.mjs',import.meta.url),'Validation',{workerMiB:96,final:v=>v.kind==='done'});
      worker.onmessage=({data:m})=>{
        if(job!==run||run.ended)return;
        switch(m.kind){
          case 'source':run.sources=m.sources;break;
          case 'progress':progress=m.text;emit('progress');break;
          case 'result':
            run.rows.push(...m.rows);run.timings[m.suite]=m.ms;emit('result');break;
          case 'error':run.errors.push({suite:m.suite,message:m.message});emit('error');break;
          case 'done':finish();break;
          default:finish('Unexpected worker response.');
        }
      };
      worker.onerror=e=>finish(e.message||'The benchmark worker could not load.');
      worker.onmessageerror=()=>finish('Browser could not decode validation data.');
      worker.postMessage({selected:run.selected});
    }catch(e){finish(e.message);}
  }
  function apply(next){
    guard(!job,'Wait for the current run or stop it before changing settings.');
    config=settings(next);
    history=history.slice(0,config.keep);
    try{
      localStorage.setItem(saveKey,JSON.stringify(config));
      localStorage.setItem(autoKey,config.auto==='off'?'0':'1');
    }catch{issue='Current settings are in memory only. Browser storage is unavailable.';}
    schedule();persistState();emit('settings');
  }
  service={
    get config(){return config;},get history(){return history;},get baseline(){return baseline;},
    get latest(){return latest;},get job(){return job;},get issue(){return issue;},get progress(){return progress;},
    subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
    async getRun(id){
      if(id&&id===latest?.id)return latest;
      const summary=history.find(r=>r.id===id)??(baseline?.id===id?baseline:null);
      if(!summary)return null;
      if(!summary.cancelled&&!summary.errors.length&&history.find(h=>!h.cancelled&&!h.errors.length)?.id===id){
        try{
          const run=await dbRequest('latest');
          if(run?.id===id)return latest=run;
        }catch{issue='Full benchmark samples unavailable. Summary retained.';}
      }
      return summary;
    },
    setBaseline(run){
      guard(!job,'Stop the run before changing its reference.');
      guard(!run||run.reference===DIGEST&&!run.cancelled&&!run.errors.length&&run.status!=='missing',
        'A cancelled or incomplete run cannot serve as a baseline.');
      baseline=run?summarize(run):null;persistState();emit('baseline');
    },
    run:start,cancel(){cancel?.();},apply,ready,
    async startMonitor(context){
      monitorCtx=context;
      await ready;
      if(automaticStart||config.auto==='off')return;
      automaticStart=true;
      if(!job)start('Studio open');
    }
  };
  return service;
}
export async function monitor(ctx){return controller(ctx).startMonitor(ctx);}
