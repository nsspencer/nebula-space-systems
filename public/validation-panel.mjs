import {controller,DIGEST,all,suites,presets,defaults,settings,profileFile,importProfile,score,statusLabel} from './validation-store.mjs';
import {openExport} from './studio-export.mjs';
import {download} from './studio-plot.mjs';
import {studyRun} from './run-manifest.mjs';

// A replay can be rescored without rerunning the solver. Bind the verdict to
// both policies, the exact reference bundle and any comparison metrics.
export function validationExport(r,policy,baseline){
  const scenario={name:'Validation · '+r.id,start:r.started,end:r.ended??r.started};
  const comparison=baseline?{id:baseline.id,reference:baseline.reference,
    metrics:baseline.rows.map(({id,count,unit,kind,peak})=>({id,count,unit,kind,peak}))}:null;
  const run=studyRun(scenario,'validation','@validation:'+r.id,{
    selected:r.selected,recordedPolicy:r.config,recordedBaseline:r.baselineId,referenceSHA256:r.reference,sources:r.sources,
    errors:r.errors,cancelled:r.cancelled,activePolicy:policy,comparison
  },baseline?['@validation:'+baseline.id]:[],{clock:'Browser execution UTC',gateAtRun:r.status});
  return {runId:r.id,startedUTC:new Date(r.started).toISOString(),gateAtRun:r.status,configuration:r.config,
    referenceSHA256:r.reference,engine:'Nebula Space Systems · client worker',files:r.sources,activePolicy:policy,baseline:baseline?.id??null,
    run:{...run,state:r.status&&r.status!=='missing'?'frozen':'unavailable'}};
}

const fmt=n=>Number.isFinite(n)?+n.toPrecision(5)+'':'—';
const sign=n=>Number.isFinite(n)?(n>0?'+':'')+fmt(n):'—';
const utc=t=>new Date(t).toISOString().slice(0,19).replace('T',' ')+' UTC';
const count=n=>n.toLocaleString('en-US');
const vtext=x=>Array.isArray(x)?x.join('   '):x===null?'null':String(x);
const runName=run=>(run.config.label?run.config.label+' · ':'')+utc(run.started);
const tone=(el,state)=>{el.dataset.vState=state;return el;};
const titles={cases:'Checks',results:'Results',history:'History',options:'Settings',sources:'Evidence'};
const policyText='Tolerance changes rescore the displayed result. Recorded verdicts remain in History.';
const brief={exact:'Categorical or count comparison. Matches give zero. Mismatches give one and always fail.',
  replay:'Numerical regression against archived software errors. This difference only measures change since the archived run.',
  measurement:'Position error against postprocessed precise data. No threshold is assumed. Enter your own requirement to score it.',
  model:'The largest absolute residual sets the verdict. Vector errors use the norm of the difference.'};

function chart(parent,row,points,choose){
  const value=p=>row.signed?p[1]-p[2]:p[3];
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 410 173');
  svg.setAttribute('role','img');svg.setAttribute('aria-label',row.title+' · '+(row.signed?'signed':'absolute')+' residuals, in '+row.unit);
  function add(tag,props,text){
    const node=document.createElementNS(ns,tag);
    for(const [k,v] of Object.entries(props))node.setAttribute(k,String(v));
    if(text!=null)node.textContent=text;svg.append(node);return node;
  }
  const label=(x,y,value,anchor='start',fill='#9db6cb')=>add('text',{x,y,fill,'font-size':10,'text-anchor':anchor},value);
  label(6,13,(row.signed?'Δ':'|Δ|')+' · '+row.unit);
  label(403,13,row.threshold==null?'No gate':'Limit  '+fmt(row.threshold),'end','#fac88b');
  const peak=Math.max(...points.map(p=>p[3]));
  // A very loose tolerance should not collapse a small but visible error curve.
  const top=peak>0?peak*1.09:row.threshold||1;
  const x=i=>83+(points.length===1?157:314*i/(points.length-1)),y=v=>row.signed?83-54*v/top:137-108*v/top;
  for(const v of (row.signed?[-top,0,top]:[0,top/2,top])){
    const at=y(v);
    add('path',{d:'M83 '+at+'H397',stroke:'#2c455b'});
    label(76,at+3,fmt(v),'end');
  }
  if(row.threshold!=null&&row.threshold<=top){
    add('path',{d:'M83 '+y(row.threshold)+'H397',stroke:'#ffc783','stroke-dasharray':'4 3'});
    if(row.signed&&row.threshold>0)add('path',{d:'M83 '+y(-row.threshold)+'H397',stroke:'#ffc783','stroke-dasharray':'4 3'});
  }
  const coords=points.map((p,i)=>x(i).toFixed(1)+','+y(value(p)).toFixed(1));
  add('polyline',{points:coords.join(' '),stroke:'#76d5dd','stroke-width':1.4,fill:'none'});
  if(points.length<=60)points.forEach((p,i)=>add('circle',{cx:x(i),cy:y(value(p)),r:2,
    fill:row.threshold!=null&&p[3]>row.threshold?'#ff948c':'#76d5dd'}));
  label(83,155,'1');label(241,155,'Sample order','middle');label(397,155,count(points.length),'end');
  const marker=add('circle',{cx:x(0),cy:y(value(points[0])),r:4.3,stroke:'#051320','stroke-width':1.2,fill:'#ffcc90'});
  parent.append(svg);
  svg.onclick=e=>{
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    choose(Math.round(Math.max(0,Math.min(1,(p.x-83)/314))*(points.length-1)));
  };
  return {svg,select:i=>{marker.setAttribute('cx',x(i));marker.setAttribute('cy',y(value(points[i])));}};
}
export async function dashboard(ctx){
  const api=controller(ctx);
  const w=ctx.windowFor('validation','Validation dashboard','wide');
  const {el,input,select,btn}=ctx;
  const box=(host,cls)=>el(host,'div','','vd-'+cls);
  const para=(host,msg,cls='hint')=>el(host,'p',msg,'vd-'+cls);
  const title=(host,msg)=>el(host,'h3',msg);
  const link=(host,label,key)=>btn(host,label,()=>ctx.command(key));
  const notice=message=>{w.notice.textContent=message;};
  const safe=fn=>async()=>{try{await fn();}catch(e){notice(e.message);}};
  const action=(host,label,fn,cls)=>btn(host,label,safe(fn),cls);
  function boxCheck(host,label,key,value){
    const row=el(host,'label','','vd-check'),field=el(row,'input');
    field.type='checkbox';field.name=key;field.checked=value;
    el(row,'span',label);return field;
  }
  function pill(host,status){return tone(el(host,'span',statusLabel[status],'vd-pill'),status);}
  const header=box(w.body,'head'),nav=el(header,'nav','','vd-tabs');
  const run=action(header,'Run checks',()=>api.run(),'primary');run.id='vd-run';
  const stop=action(header,'Stop',()=>api.cancel());stop.id='vd-stop';
  const message=box(w.body,'progress');message.setAttribute('role','status');
  const stage=box(w.body,'stage');
  const buttons={};
  let view='cases',active=null,key='',search='',type='all',category='all',order='group';
  const setTab=id=>{view=id;render();w.body.scrollTop=0;};
  for(const [id,text] of Object.entries(titles)){
    buttons[id]=action(nav,text,()=>setTab(id));buttons[id].id='vd-'+id;
  }
  const apply=(input,announce)=>{
    api.apply({...api.config,...input});
    if(announce)notice(announce);
  };
  const selected=()=>api.config.selected;
  function drawProgress(){
    const job=api.job;
    run.disabled=!!job;
    run.textContent='Run '+selected().length+' '+(selected().length===1?'group':'groups');
    stop.hidden=!job;stop.disabled=!!job?.ended;
    message.hidden=!job;
    if(job)message.textContent=api.progress+' · '+job.rows.length+' metrics ready';
  }
  function render(){
    for(const [id,b] of Object.entries(buttons))b.setAttribute('aria-pressed',String(view===id));
    if(!w.body.isConnected)return;
    drawProgress();stage.replaceChildren();
    if(api.issue)para(stage,api.issue,'alert');
    const jobs=api.job?[api.job]:[];
    if(api.job&&view!=='results')para(stage,'Running in a separate browser worker. You can close this window and return. Stop cancels the active worker.');
    if(view==='cases')cases();
    if(view==='results')results(jobs[0]??active);
    if(view==='history')history();
    if(view==='options')options();
    if(view==='sources')sources();
  }
  async function display(id){
    active=await api.getRun(id);
    category='all';type='all';search='';key='';setTab('results');
  }
  function cases(){
    title(stage,'Independent reference checks');
    para(stage,'Recompute fixed test cases with the current browser engine. Your open scenario stays separate. For your own data, use Orbit comparison or Accuracy & convergence.');
    const presetsRow=box(stage,'controls');
    for(const [id,label] of [['quick','Quick'],['reference','All controls'],['historical','Flight data'],['full','Full replay']]){
      const b=action(presetsRow,label,()=>apply({selected:presets[id]}));
      b.setAttribute('aria-pressed',String(selected().join()===presets[id].join()));b.disabled=!!api.job;
    }
    action(presetsRow,'Annual controls…',async()=>(await import('./annual-panel.mjs')).annualPanel(ctx));
    action(presetsRow,'GMAT checks…',async()=>(await import('./gmat-panel.mjs')).openGmat(ctx));
    const last=api.history[0];
    if(last)action(presetsRow,'Latest results',()=>display(last.id));
    const grid=box(stage,'checks');
    for(const id of all){
      const suite=suites[id],line=el(grid,'label','','vd-case');
      const field=el(line,'input');
      field.type='checkbox';field.name='suite';field.value=id;field.checked=selected().includes(id);field.disabled=!!api.job;
      const content=box(line,'info');
      el(content,'strong',suite.name);
      el(content,'small',suite.source);
      const last=api.history.find(r=>r.selected.includes(id));
      if(last){
        const status=last.errors.some(e=>e.suite===id)?'missing':
          ['missing','fail','regression','observed','pass'].find(s=>last.rows.some(r=>r.suite===id&&r.original.status===s))??'missing';
        const lastState=pill(line,status);
        lastState.title='Last recorded on '+utc(last.started);
      }
      field.onchange=()=>{
        if(!field.checked&&selected().length===1){field.checked=true;return notice('Select at least one group.');}
        apply({selected:field.checked?[...selected(),id]:selected().filter(k=>k!==id)});
        grid.parentElement?.focus();
        stage.querySelector('input[value="'+id+'"]')?.focus({preventScroll:true});
      };
    }
    para(stage,'Quick uses short controls. All controls adds a coverage trade, 19 force cases, four seven-day solver comparisons and a three-satellite delivery simulation. Full replay includes 66 flight-data arcs and may take minutes.');
    para(stage,'A pass indicates agreement within configured limits. Flight errors without a requirement remain observations. Check Evidence for assumptions and gaps.');
    const bar=box(stage,'controls');
    link(bar,'Orbit comparison…','estimation');
    link(bar,'Accuracy & convergence…','precision');
    action(bar,'Schedule checks',()=>setTab('options'));
  }
  function sources(){
    title(stage,'Evidence and limits');
    para(stage,'Current production routines evaluate independent reference cases on this device. A matching model checks implementation. Error against precise ephemerides includes physical uncertainty. Stored residuals only track software changes.');
    const table=el(stage,'div','','vd-evidence');
    for(const [k,suite] of Object.entries(suites)){
      const item=el(table,'article');
      el(item,'strong',suite.name);
      el(item,'small',suite.source);
      para(item,suite.scope,'description');para(item,suite.limits);
      const b=action(item,'Run this group',async()=>{apply({selected:[k]});await api.run();});
      b.disabled=!!api.job;
    }
    title(stage,'Outside these comparisons');
    para(stage,'Live orbital element quality, cloud extrapolation, real hardware calibration, installed antenna patterns, unrestricted scheduling and user-defined expressions require separate evidence. No STK run is claimed. A small residual is specific to the supplied inputs.');
    para(stage,'The worker verifies this SHA-256 digest before every run. Individual source hashes appear in each exported run record.');
    el(stage,'code',DIGEST,'vd-hash');
    const bar=box(stage,'controls');
    if(active?.sources)action(bar,'Export sources…',()=>openExport({title:'Reference manifest',filename:'reference-manifest',
      rows:[['Packaged source','SHA-256'],...Object.entries(active.sources)],metadata:validationExport(active)}));
  }

  function options(){
    const c=api.config;
    title(stage,'Regression rules');
    const enabled=boxCheck(stage,'Flag increases above the pinned baseline allowance','regress',c.regress);
    const row=box(stage,'fieldrow');
    const allowed=input(row,'Allowance · %','allowancePct',c.allowancePct,'number',{min:0,max:1e6});
    const keep=input(row,'Saved runs','keep',c.keep,'number',{min:1,max:30});
    const label=input(row,'Run label','runLabel',c.label,'text',{maxLength:80,required:false,placeholder:'e.g. solver build'});
    para(stage,'Pin a previous run in History. The allowance is a percentage of each original numerical tolerance, or of the pinned peak for flight data. At 0%, any increase is flagged. Current absolute limits still apply.');
    title(stage,'Automatic checks');
    const automatic=box(stage,'fieldrow');
    const auto=select(automatic,'Start checks','auto',{off:'Manual only',open:'Once per Studio session',repeat:'On open and repeat'},c.auto);
    const period=input(automatic,'Repeat every · min','minutes',c.minutes,'number',{min:5,max:10080});
    const disable=()=>period.disabled=auto.value!=='repeat';
    auto.onchange=disable;disable();
    para(stage,'Automatic runs use the groups selected in Checks when Studio opens in this browser. Repeat waits until the page is visible in Studio after the chosen interval. A closed page runs no jobs. Each tab operates independently.');
    const saveBar=box(stage,'controls');
    const read=()=>settings({...c,label:label.value.trim(),keep:keep.valueAsNumber,minutes:period.valueAsNumber,
      regress:enabled.checked,allowancePct:allowed.valueAsNumber,auto:auto.value});
    action(saveBar,'Save settings',()=>apply(read(),'Settings saved. Select Run to check now.'),'primary').disabled=!!api.job;
    action(saveBar,'Export settings',()=>download(profileFile(read()),'validation-settings.json','application/json'));
    action(saveBar,'Import settings…',()=>file.click()).disabled=!!api.job;
    const file=el(saveBar,'input');file.type='file';file.accept='.json,application/json';file.hidden=true;
    file.onchange=safe(async()=>{
      const blob=file.files[0];if(!blob)return;
      if(blob.size>100000)throw Error('Choose a settings file under 100 kB.');
      api.apply(importProfile(await blob.text()));notice('Imported settings. Automatic runs are off.');
    });
    para(stage,'Import includes groups, limits and regression rules. Automatic runs require local opt-in. Settings and history belong to this browser and site. Reduce saved runs to discard older summaries. The pinned baseline is retained separately.');
    title(stage,'Custom limits');
    para(stage,'Select a metric in Results to adjust its allowed absolute error. '+policyText);
    for(const [id,limit] of Object.entries(c.limits)){
      const r=box(stage,'controls');el(r,'span',id+' · '+limit);
      action(r,'Remove override',()=>{const limits={...c.limits};delete limits[id];apply({limits});}).disabled=!!api.job;
    }
    if(!Object.keys(c.limits).length)para(stage,'Original tolerances in use.');
    const reset=box(stage,'controls');
    action(reset,'Reset all limits',()=>apply({limits:{}},'Original tolerances restored.')).disabled=!!api.job||!Object.keys(c.limits).length;
    action(reset,'Restore defaults',()=>apply(defaults(),'Default groups, limits and settings restored.')).disabled=!!api.job;
  }
  function pin(host,r){
    const held=api.baseline?.id===r.id;
    const b=action(host,held?'Unpin':'Pin baseline',()=>{api.setBaseline(held?null:r);notice(held?'Baseline removed.':'Pinned '+runName(r));});
    b.disabled=!!api.job||r.status==='missing';return b;
  }
  function history(){
    title(stage,'Saved validation runs');
    if(!api.history.length&&!api.baseline)return para(stage,'No checks recorded here yet. Select Checks to run a reference group.');
    para(stage,'Each row records the verdict under the settings used for that run. Open it to rescore with today’s limits. Only the last complete run keeps full samples. Pin a run to compare matching metrics against its peak errors.');
    const list=box(stage,'history');
    for(const r of [api.baseline,...api.history.filter(r=>r.id!==api.baseline?.id)].filter(Boolean)){
      const row=box(list,'session'),meta=box(row,'info');
      if(r.id===api.baseline?.id)el(meta,'small','PINNED BASELINE');
      el(meta,'strong',runName(r));
      el(meta,'small',r.origin+' · '+r.rows.length+' metrics · '+(r.elapsed/1000).toFixed(2)+' s · '+r.selected.map(k=>suites[k].name).join(', '));
      pill(row,r.status);
      const tools=box(row,'controls');
      action(tools,'Open',()=>display(r.id)).disabled=!!api.job;
      pin(tools,r);
      action(tools,'Use settings',()=>{api.apply({...r.config,auto:'off'});notice('Settings restored. Automatic runs are off.');setTab('cases');}).disabled=!!api.job;
      action(tools,'Run record',()=>downloadRecord(r));
    }
    action(stage,'Export history…',()=>openExport({title:'Validation history',filename:'validation-history',
      metadata:{run:{...studyRun({name:'Validation history',start:api.history.at(-1)?.started,end:api.history[0]?.ended},
        'validation','@validation:history',api.history.map(r=>({id:r.id,inputs:validationExport(r).run.inputs,gateAtRun:r.status})),
        api.history.map(r=>'@validation:'+r.id)),state:'frozen'}},rows:[
      ['Started UTC','ID','Trigger','Label','Groups','Metrics','Recorded verdict','Compared','Baseline','Elapsed (s)','Reference SHA-256'],
      ...api.history.map(r=>[new Date(r.started).toISOString(),r.id,r.origin,r.config.label,r.selected.join(' '),r.rows.length,r.status,r.compared,r.baselineId,r.elapsed/1000,r.reference])
    ]}));
  }
  function downloadRecord(r){
    download(JSON.stringify({format:'orbital-field-validation',version:1,run:r},null,2),'validation-'+r.id+'.json','application/json');
  }
  function results(r){
    if(!r){title(stage,'No validation run');para(stage,'Choose your test groups or use Run to start the quick checks.');return;}
    const s=score(r,api.config,api.baseline),running=!!api.job;
    const metadata=validationExport(r,api.config,api.baseline);
    const strip=box(stage,'strip'),name=box(strip,'info');
    el(name,'strong',runName(r));
    el(name,'small',count(s.checks)+' comparisons · '+r.rows.length+' metrics'+(running?' · in progress':
      ' · '+(r.elapsed/1000).toFixed(2)+' s · Recorded '+statusLabel[r.status]));
    if(!running)pill(strip,s.status);
    const tools=box(strip,'controls');
    if(!running){pin(tools,r);action(tools,'Run record',()=>downloadRecord(r));}
    if(r.cancelled)para(stage,'Cancelled. This run is incomplete and cannot be pinned.','alert');
    for(const error of r.errors)para(stage,(suites[error.suite]?.name??'Validation')+' · '+error.message,'alert');
    if(!running&&s.missing.length)para(stage,'Missing evidence for '+s.missing.map(k=>suites[k].name).join(', ')+'.','alert');
    if(!r.rows.length)return;
    const summary=box(stage,'summary');
    for(const [status,n] of Object.entries(s.state)){
      const block=tone(box(summary,'stat'),status);el(block,'strong',String(n));el(block,'small',statusLabel[status]);
    }
    if(api.baseline){
      para(stage,api.baseline.id===r.id?'This is the pinned baseline. Run again to measure change.':
        s.matched+' of '+r.rows.length+' metrics compared to '+runName(api.baseline)+'. '+(api.config.regress?'Increases beyond the allowance are flagged.':'Regression gate disabled.'));
    }else if(s.state.observed)para(stage,'Observed rows have no acceptance limit. Their forecast errors are measured separately from solver agreement.');
    if(!running&&r.rows.some(row=>row.original?.threshold!==s.rows.find(x=>x.id===row.id)?.threshold))para(stage,'Displayed with revised limits. The saved verdict and original limits are unchanged.','alert');
    const filters=box(stage,'filters');
    const values={all:'All groups',...Object.fromEntries(r.selected.map(k=>[k,suites[k].name]))};
    const group=select(filters,'Group','group',values,category);
    const status=select(filters,'Outcome','status',{all:'All outcomes',...statusLabel},type);
    const q=input(filters,'Find metric','query',search,'search',{placeholder:'Name or unit',required:false});
    const sort=select(filters,'Order','order',{group:'By group',worst:'Largest / limit',change:'Increase / allowance'},order);
    const grid=box(stage,'split'),left=box(grid,'left'),right=box(grid,'detail');
    const actions=box(left,'controls');
    action(actions,'Export metrics…',()=>openExport({
      title:'Validation metrics · displayed selection',filename:'validation-metrics',metadata:{...metadata,selection:{search,category,type,order}},
      rows:[['Group','Metric','Unit','Samples','Outcome','Peak','RMS','Median','Limit','Original limit','Recorded outcome','Baseline peak','Change','Over limit','Worst sample','Source','Kind'],
        ...filtered.map(m=>[suites[m.suite].name,m.title,m.unit,m.count,m.status,m.peak,m.rms,m.median,m.threshold,m.original?.threshold,m.original?.status,
          m.initial,m.delta,m.over,m.worst?.[0],suites[m.suite].source,m.kind])]
    }));
    const shown=el(actions,'small');
    const list=box(left,'list');
    let filtered=[];
    function selectRow(m,focus){
      key=m.id;
      for(const b of list.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.metric===key));
      detail(r,m,right,metadata);
      if(focus&&grid.clientWidth<655)right.scrollIntoView({block:'start'});
    }
    function update(){
      search=q.value;category=group.value;type=status.value;order=sort.value;
      const terms=search.toLowerCase().trim().split(/\s+/);
      filtered=s.rows.filter(m=>(category==='all'||m.suite===category)&&(type==='all'||m.status===type)&&
        terms.every(t=>(m.title+' '+suites[m.suite].name+' '+m.unit+' '+m.kind).toLowerCase().includes(t)));
      const ratio=m=>order==='change'?m.delta==null?-Infinity:m.delta/(m.allowance||1e-100):
        m.threshold==null?-Infinity:m.peak/(m.threshold||1e-100);
      if(order!=='group')filtered.sort((a,b)=>ratio(b)-ratio(a));
      list.replaceChildren();right.replaceChildren();
      shown.textContent=filtered.length+' of '+s.rows.length;
      actions.querySelector('button').disabled=running;
      if(!filtered.length){para(list,'No matching metrics. Clear the filters to see more.');return;}
      let family='';
      for(const m of filtered){
        if(m.suite!==family&&order==='group'){family=m.suite;el(list,'small',suites[family].name,'vd-family');}
        const b=tone(action(list,'',()=>selectRow(m,true),'vd-metric'),m.status);
        b.dataset.metric=m.id;
        const text=box(b,'info');el(text,'span',m.title);el(text,'small',statusLabel[m.status]+(order==='group'?'':' · '+suites[m.suite].name));
        const stats=box(b,'info');
        el(stats,'span',fmt(m.peak)+' '+m.unit);
        el(stats,'small',m.threshold==null?'No limit':'≤ '+fmt(m.threshold));
      }
      const current=filtered.find(m=>m.id===key)??filtered.find(m=>m.status==='fail'||m.status==='regression')??
        filtered.find(m=>m.kind!=='exact')??filtered[0];
      selectRow(current);
      const target=list.querySelector('[aria-pressed=true]');
      if(target)list.scrollTop=target.offsetTop>list.clientHeight-65?Math.max(0,target.offsetTop-50):0;
    }
    q.oninput=group.onchange=status.onchange=sort.onchange=update;update();
  }

  function detail(run,row,parent,metadata){
    parent.replaceChildren();
    const meta=suites[row.suite],caption=box(parent,'caption');
    el(caption,'small',meta.name+' · '+meta.source);pill(caption,row.status);
    title(parent,row.title);
    const desc=box(parent,'numbers');
    const quantity=(name,value)=>{
      const group=box(desc,'info');
      el(group,'small',name);el(group,'strong',value);
    };
    quantity('Peak · '+row.unit,fmt(row.peak));
    quantity('RMS',fmt(row.rms));
    quantity('Median',fmt(row.median));
    quantity('Over limit',row.over==null?'—':count(row.over)+' / '+count(row.count));
    if(row.initial!=null){
      quantity('Baseline',fmt(row.initial));quantity('Change',sign(row.delta));quantity('Allowance',fmt(row.allowance));
    }
    if(row.kind!=='exact'){
      const controls=box(parent,'controls');
      const limit=input(controls,'Absolute limit · '+row.unit,'limit',row.threshold??'','number',{min:0,required:false,placeholder:'No limit'});
      limit.disabled=!!api.job;
      const applyLimit=()=>{
        if(!limit.value||!limit.reportValidity())throw Error('Enter a nonnegative number, or restore the default.');
        const limits={...api.config.limits,[row.id]:limit.valueAsNumber};
        type='all';apply({limits},policyText);
      };
      const set=action(controls,'Apply limit',applyLimit);set.disabled=!!api.job;
      limit.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();set.click();}};
      const clear=action(controls,'Default',()=>{
        const limits={...api.config.limits};delete limits[row.id];
        type='all';apply({limits},policyText);
      });
      clear.disabled=!!api.job||!Object.hasOwn(api.config.limits,row.id);
      clear.title=row.limit===null?'No assumed limit':'Restore '+row.limit+' '+row.unit;
    }
    para(parent,brief[row.kind]);
    if(row.signed)para(parent,'Signed samples use Studio minus reference. Summary statistics and limits use absolute magnitudes.');
    const inspect=box(parent,'reading');
    function sample(point,i){
      inspect.replaceChildren();el(inspect,'strong',point[0]);
      for(const [k,label] of [[1,'Current'],[2,'Reference'],[3,'|Δ|']]){
        const line=box(inspect,'line');el(line,'small',label);
        el(line,'span',vtext(point[k]));
      }
    }
    if(row.points){
      const picker=box(parent,'controls');
      let points=row.points;
      const show=select(picker,'Samples','points',{all:'All samples',out:'Over limit'},'all');
      show.disabled=!row.over;
      const mission=row.kind==='measurement'||row.kind==='replay'||row.suite==='envelopes';
      const vehicle=mission&&select(picker,'Vehicle','vehicle',{all:'All spacecraft',
        ...Object.fromEntries([...new Set(points.map(p=>p[0].split(' · ')[0]))].map(v=>[v,v]))},'all');
      const plot=box(parent,'plot');
      const progress=box(parent,'controls');
      const pager=el(progress,'input');pager.type='range';pager.name='sample';pager.min='1';pager.setAttribute('aria-label','Sample number');
      const index=el(progress,'small');
      const max=action(progress,'Worst',()=>choose(which));
      const source=box(parent,'controls');
      const output=action(source,'Export samples…',()=>openExport({
        title:meta.name+' · '+row.title,filename:'validation-'+row.id,visual:points.length?trace.svg:null,
        metadata:{...metadata,unit:row.unit,limit:row.threshold,source:meta.source,scope:meta.scope,
          selection:{metric:row.id,samples:show.value,vehicle:vehicle?.value??'all'}},
        rows:[['Case','Sample',...(Array.isArray(row.points[0]?.[1])?['Current X','Current Y','Current Z','Reference X','Reference Y','Reference Z']:['Current','Reference']),'Absolute error','Unit','Limit'],
          ...points.map((p,i)=>[row.id,p[0],...[p[1],p[2]].flat(),p[3],row.unit,row.threshold])]
      }));
      let trace,which;
      function choose(i){
        pager.value=String(i+1);index.textContent=count(i+1)+' / '+count(points.length);
        trace.select(i);sample(points[i],i);
      }
      function refresh(){
        points=row.points.filter(p=>(show.value==='all'||p[3]>row.threshold)&&
          (!vehicle||vehicle.value==='all'||p[0].split(' · ')[0]===vehicle.value));
        plot.replaceChildren();
        pager.max=String(points.length);
        max.disabled=pager.disabled=!points.length;
        output.disabled=!!api.job;
        if(!points.length){inspect.replaceChildren();index.textContent='0 samples';return;}
        trace=chart(plot,row,points,choose);
        which=points.reduce((a,p,i)=>p[3]>points[a][3]?i:a,0);
        choose(which);
      }
      show.onchange=refresh;if(vehicle)vehicle.onchange=refresh;
      pager.oninput=()=>choose(pager.valueAsNumber-1);
      refresh();
    }else{
      sample(row.worst,0);
      para(parent,'Stored summary. Run this group again to explore its individual samples.');
    }
    const why=el(parent,'details');el(why,'summary','Assumptions and provenance');
    para(why,meta.scope,'description');para(why,meta.limits);
    if(run.timings[row.suite]!=null)para(why,'Worker time '+fmt(run.timings[row.suite]/1000)+' s.');
    for(const file of meta.files){
      el(why,'small',file);el(why,'code',run.sources[file]??'Reference hash unavailable','vd-hash');
    }
    if(!meta.files.length)para(why,'The test inputs and formulas ship in validation-compute.mjs.');
  }
  await api.ready;
  if(!w.body.isConnected)return;
  if(api.history.length)active=await api.getRun(api.history[0].id);
  if(!w.body.isConnected)return;
  view=api.job||active?'results':'cases';
  const off=api.subscribe(event=>{
    if(!w.body.isConnected)return;
    if(event==='start'){
      key='';type=category='all';search='';
      if(api.job.origin==='Manual')view='results';
      notice('');
    }
    if(event==='finish')active=api.latest;
    if(['progress','result'].includes(event)){
      drawProgress();return;
    }
    render();
  });
  const observer=new MutationObserver(()=>{
    if(!w.body.isConnected){off();observer.disconnect();}
  });
  observer.observe(ctx.root,{childList:true});observer.observe(w.shell,{childList:true});
  render();
}
