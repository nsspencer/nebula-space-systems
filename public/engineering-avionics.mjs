// Mission-rehearsal logic. Decisions only use telemetry already sampled.
// Rule precedence follows GUI order. This module has no device or link I/O.
export function avionicsDefaults(){
  return {
    computer:{processorMHz:250,memoryMB:128,watchdogS:15,restartS:45,resetOnOverrun:false,disabledWhenSafe:true},
    tasks:[{name:'Attitude',enabled:false,inMode:'',periodMs:100,cycles:75000,deadlineMs:80,ramMB:4},
      {name:'Product compression',enabled:false,inMode:'Processing',periodMs:500,cycles:10000000,deadlineMs:500,ramMB:32}],
    rules:[{name:'Recorder protection',enabled:false,metric:'storageMB',operator:'atLeast',limit:400,persistenceS:20,
      durationS:120,action:'process',pitchDeg:0,rearmS:60}],
    monitors:[{name:'Tracker unavailable',enabled:true,metric:'trackerOn',operator:'atMost',limit:0,persistenceS:10},
      {name:'Processor overloaded',enabled:true,metric:'missedDeadlines',operator:'atLeast',limit:1,persistenceS:0}],
    checkpoints:[{name:'Navigation online',enabled:true,metric:'fix',operator:'atLeast',limit:1,startS:0,endS:180},
      {name:'Stored a product',enabled:true,metric:'storageMB',operator:'atLeast',limit:1,startS:0,endS:1800}],
    reference:[{name:'Imported charge',enabled:false,metric:'batteryPct',elapsedS:10,expected:85,tolerance:2}]
  };
}
function check(yes,m){if(!yes)throw Error(m);}
export function validateAvionics(d){
  for(const [key,v] of Object.entries(d)){
    const ids=new Set();
    for(const x of Array.isArray(v)?v:[v]){
      for(const [k,z] of Object.entries(x)){
        if(z==null||typeof z==='number'&&(!Number.isFinite(z)||z<0&&!['pitchDeg','limit','expected'].includes(k)))
          throw Error('Check '+key+' · '+k+'.');
      }
      if(Array.isArray(v)){
        check(x.name.trim()&&!ids.has(x.name),'Use a distinct name per '+key+' entry.');ids.add(x.name);
      }
      if(key==='tasks')check(x.periodMs>0&&x.deadlineMs>0,'Task periods and deadlines must be positive.');
      if(key==='checkpoints')check(x.endS>=x.startS,'Check procedure window for '+x.name+'.');
    }
  }
  check(d.computer.processorMHz>0&&d.computer.memoryMB>0,'Enter available processor capacity and memory.');
}
export function initialComputer(){
  return {session:{},misses:0,restarts:0,overrun:0,active:null,tests:[],alerts:[],actions:[],latched:{},peak:0,unknown:[]};
}
// Fixed priority, periodic CPU demand. Response-time iteration includes
// interference from all higher-priority tasks assigned to this mode.
export function scheduleCpu(d,mode,safe){
  const tasks=safe&&d.computer.disabledWhenSafe?[]:d.tasks.filter(x=>x.enabled&&(!x.inMode||x.inMode===mode));
  let utilization=0,ramMB=0,missedDeadlines=0;
  const earlier=[];
  for(const x of tasks){
    const ms=x.cycles/(d.computer.processorMHz*1000);
    utilization+=ms/x.periodMs;ramMB+=x.ramMB;
    const budget=Math.min(x.deadlineMs,x.periodMs);
    let response=ms,settled=false;
    for(let k=0;k<500&&response<=budget;k++){
      const next=ms+earlier.reduce((a,h)=>a+Math.ceil(response/h.period)*h.ms,0);
      if(next===response){settled=true;break;}
      response=next;
    }
    missedDeadlines+=Number(!settled);
    earlier.push({ms,period:x.periodMs});
  }
  return {taskPct:100*utilization,ramMB,missedDeadlines,memoryExceeded:ramMB>d.computer.memoryMB};
}
const read=(x,r)=>typeof r[x.metric]==='boolean'?+r[x.metric]:Number.isFinite(r[x.metric])?r[x.metric]:null;
const satisfied=(x,v)=>v!=null&&(x.operator==='atLeast'?v>=x.limit:v<=x.limit);
export function tickComputer(d,s,row,q){
  const end=row.tS+row.dtS;
  s.peak=Math.max(s.peak,row.taskPct);
  const high=row.missedDeadlines||row.memoryExceeded||row.taskPct>100;
  if(high&&row.cpuOn){
    s.overrun+=row.dtS;s.misses+=row.dtS;
    if(d.computer.resetOnOverrun&&s.overrun>=d.computer.watchdogS){
      q.boot=end+d.computer.restartS;s.restarts++;s.overrun=0;
      q.events.push({tS:end,event:'Watchdog reset',detail:'Processor unavailable until '+q.boot+' s'});
    }
  }else s.overrun=0;
  for(const group of ['monitors','rules'])for(const x of d[group]){
    if(!x.enabled)continue;
    const id=group+' '+x.name,v=read(x,row);
    const f=s.session[id]??={start:null,armed:0,active:false,known:0};
    if(v!=null)f.known++;
    if(!satisfied(x,v)){f.start=null;f.active=false;continue;}
    f.start??=row.tS;
    if(f.active||end<f.armed||end-f.start<x.persistenceS)continue;
    if(group==='rules'&&(s.active?.until>end||!row.cpuOn))continue;
    f.active=true;
    const e={tS:end,name:x.name,metric:x.metric,value:v,limit:x.limit,mode:row.mode};
    if(group==='rules'){
      s.active={name:x.name,action:x.action,pitchDeg:x.pitchDeg,until:end+x.durationS};
      f.armed=s.active.until+x.rearmS;s.actions.push({...e,...s.active});
    }else s.alerts.push(e);
    q.events.push({tS:end,event:group==='rules'?'Autonomy':'Monitor',detail:x.name});
  }
  for(const group of ['checkpoints','reference'])for(const x of d[group]){
    if(!x.enabled)continue;
    const id=group+' '+x.name;
    const ref=group==='reference',start=ref?x.elapsedS:x.startS,stop=ref?x.elapsedS:x.endS;
    if(end+1e-7<start||end>stop+1e-7||s.latched[id]?.status==='pass')continue;
    const v=read(x,row);
    if(v==null)continue;
    const passed=ref?Math.abs(v-x.expected)<=x.tolerance:satisfied(x,v);
    s.latched[id]={tS:end,value:v,status:passed?'pass':'fail'};
  }
}
export function endComputer(d,s){
  const tests=[];
  for(const key of ['checkpoints','reference'])for(const x of d[key].filter(x=>x.enabled)){
    tests.push({name:x.name,metric:x.metric,source:key,status:'unknown',...s.latched[key+' '+x.name],expected:x.expected??x.limit,
      operator:x.operator??'within',tolerance:x.tolerance??null});
  }
  for(const key of ['monitors','rules'])for(const x of d[key].filter(x=>x.enabled)){
    if(!s.session[key+' '+x.name]?.known)tests.push({name:x.name,metric:x.metric,source:key,status:'unknown'});
  }
  return {tests,alerts:s.alerts,actions:s.actions,metrics:{processorResets:s.restarts,processorOverrunS:s.misses,taskPeakPct:s.peak,
    procedurePass:tests.filter(x=>x.status==='pass').length,procedureFail:tests.filter(x=>x.status==='fail').length,
    procedureUnknown:tests.filter(x=>x.status==='unknown').length,autonomyEvents:s.actions.length}};
}
export function parseTelemetry(text){
  const lines=text.trim().replace(/^\ufeff/,'').split(/\r?\n/);
  check(lines.shift().trim()==='elapsedS,metric,expected,tolerance','Use CSV header elapsedS,metric,expected,tolerance');
  return lines.map((line,i)=>{
    const p=line.split(',').map(s=>s.trim());
    check(p.length===4&&p.every(Boolean)&&[p[0],p[2],p[3]].every(v=>Number.isFinite(Number(v)))&&+p[0]>=0&&+p[3]>=0,
      'Check telemetry row '+(i+2)+'.');
    return {name:'Telemetry '+(i+1),enabled:true,metric:p[1],elapsedS:+p[0],expected:+p[2],tolerance:+p[3]};
  });
}
