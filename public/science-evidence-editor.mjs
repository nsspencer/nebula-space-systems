// The editor owns incomplete text only. Studio's shared validator checks the
// actual contract. Results always show saved or explicitly rechecked evidence.
const pretty=v=>JSON.stringify(v,null,2);
const kinds={statistic:'Statistic',series:'Reference series',invariant:'Invariant',convergence:'Convergence',uncertainty:'Uncertainty'};
const metrics={statistic:{mean:'Mean',sd:'Sample deviation',rms:'RMS',min:'Minimum',max:'Maximum'},
  series:{maxAbs:'Maximum absolute error',rmse:'RMSE',mae:'Mean absolute error',bias:'Bias'}};
const descriptions={
  statistic:'Check one statistic across valid samples against the expected value.',
  series:'Compare with matching rows, coordinates, times, units and frames. Each saved reference is pinned by its digest.',
  invariant:'Every valid sample must stay within tolerance of the expected value.',
  convergence:'Test the final change between successive values. Optionally cap its magnitude relative to the previous change.',
  uncertainty:'Compare the fraction of residuals inside the specified multiple of standard uncertainty to the expected fraction.'
};
const numeric=['atol','rtol','minCoverage','expected','ratio','multiplier'];
const optional=['rtol','minCoverage','ratio'];
const availableColumns=port=>Array.isArray(port?.columns)?port.columns.filter(c=>c?.id&&['number','scalar'].includes(c.type??'number')):[];
function typedRules(rules){
  return structuredClone(rules).map((rule,i)=>{
    for(const key of numeric){
      if(!Object.hasOwn(rule,key))continue;
      const value=rule[key];
      if(typeof value!=='string')continue;
      if(!value.trim()&&optional.includes(key)){delete rule[key];continue}
      if(!value.trim()||!Number.isFinite(Number(value)))throw Error('Rule '+(i+1)+' · '+key+' requires a finite number.');
      rule[key]=Number(value);
    }
    return rule;
  });
}
function parseRules(raw){
  const rules=JSON.parse(raw);
  if(!Array.isArray(rules)||rules.some(r=>!r||!Object.hasOwn(kinds,r.kind)))throw Error('Enter an array of supported validation rules.');
  return rules;
}
function filesFor(science){
  const files=new Map();
  for(const d of science?.datasets??[])files.set(d.digest,'Dataset · '+d.name);
  for(const r of [...(science?.runs??[])].reverse())for(const o of r.outputs)
    if(!files.has(o.digest))files.set(o.digest,'Run · '+r.definition.name+' · '+o.id);
  return files;
}
export function evidenceEditor(ui,{host,outputs,definition,recovery,edit,read}){
  const {ctx:{el},row,select,field,button,area,section,sessionCall,notice}=ui;
  const state=recovery??{rules:structuredClone(definition.rules??[])};
  const initial=definition.rules!==undefined;
  let controls=[];
  const root=el(host,'div','','sci-rules');
  el(root,'h4','Evidence rules');
  el(root,'p','Check a column across a run. Set a minimum fraction of usable samples, from 0 to 1. Open Results to verify saved outputs without rerunning an analysis.','sci-note');
  const toolbar=row(root),panel=el(root,'div'),references=el(root,'div');
  const source=()=>state.raw===undefined?typedRules(state.rules):parseRules(state.raw);
  function bind(parent,item,key,name,placeholder=''){
    const input=field(parent,name,item[key]);
    input.placeholder=placeholder;
    if(numeric.includes(key))input.inputMode='decimal';
    input.oninput=()=>item[key]=input.value;
  }
  function choice(parent,name,list,value,change){
    const v=value??'';
    if(!list.some(([key])=>key===v))list.unshift([v,v?'Unavailable · '+v:'Choose…']);
    const input=select(parent,name,list,v);
    input.onchange=()=>{change(input.value);draw();edit()};
  }
  function reference(card,r,name){
    const sources=filesFor(ui.ctx.project.science),saved=r.reference?.digest;
    if(saved&&!sources.has(saved))sources.set(saved,'Locked reference');
    const items=[...sources].map(([digest,title])=>['file:'+digest,title+' · '+digest.slice(0,12)]);
    for(const item of controls)items.push(['control:'+item.id,'Independent · '+item.name]);
    if(r.reference?.control&&!controls.some(c=>c.id===r.reference.control))
      items.push(['control:'+r.reference.control,'Independent · '+r.reference.control]);
    const value=saved?'file:'+saved:r.reference?.control?'control:'+r.reference.control:'';
    choice(row(card),name+' reference',items,value,key=>{
      if(key.startsWith('control:'))r.reference={control:key.slice(8)};
      else if(key.startsWith('file:'))r.reference={digest:key.slice(5),citation:''};
      else delete r.reference;
    });
    if(saved){
      bind(row(card),r.reference,'citation',name+' citation','Source or method');
      el(card,'small','User reference · '+saved);
    }else if(r.reference?.control){
      const info=controls.find(c=>c.id===r.reference.control);
      el(card,'small',info?info.citation+' · '+info.digest:'Browse controls to inspect the reference.');
    }
  }
  function draw(){
    panel.replaceChildren();
    if(state.raw!==undefined){
      const text=area(panel,'Evidence rules JSON',state.raw,10);
      text.oninput=()=>state.raw=text.value;
      button(panel,'Use rule controls',()=>{
        state.rules=parseRules(state.raw);delete state.raw;draw();edit();
      });
      return;
    }
    const schema=outputs(),ports=Array.isArray(schema)?schema.filter(p=>p?.id):[];
    if(!ports.length)el(panel,'p','Declare at least one output in Output schema to bind checks.','sci-note');
    for(const [i,r] of state.rules.entries()){
      const card=el(panel,'div','','sci-factor'),title=row(card),name='Rule '+(i+1);
      const port=ports.find(p=>p.id===r.output),cols=availableColumns(port);
      bind(title,r,'id',name+' ID');
      choice(title,name+' kind',Object.entries(kinds),r.kind,kind=>{
        const {id,output,column,unit,atol,rtol,minCoverage}=r;
        state.rules[i]={id,output,column,unit,atol,kind,...(rtol!==undefined&&{rtol}),...(minCoverage!==undefined&&{minCoverage}),
          ...(metrics[kind]&&{metric:Object.keys(metrics[kind])[0]}),
          ...(kind==='uncertainty'&&{multiplier:1})};
      });
      button(title,'Remove rule',()=>{state.rules.splice(i,1);draw();edit()});
      el(card,'p',descriptions[r.kind],'sci-note');
      const line=row(card);
      choice(line,name+' output',ports.map(p=>[p.id,p.id]),r.output,value=>{
        const column=availableColumns(ports.find(p=>p.id===value))[0];
        r.output=value;r.column=column?.id??'';r.unit=column?.unit??'';delete r.sigma;
      });
      const options=list=>list.map(c=>[c.id,c.id+' · '+(c.unit??'1')]);
      if(cols.length)choice(line,name+' column',options(cols),r.column,key=>{
        r.column=key;r.unit=cols.find(c=>c.id===key)?.unit??'1';delete r.sigma;
      });
      else{
        bind(line,r,'column',name+' column','Column ID');
        bind(line,r,'unit',name+' unit','1 if unitless');
      }
      if(metrics[r.kind])choice(line,name+' metric',Object.entries(metrics[r.kind]),r.metric,key=>r.metric=key);
      if(r.kind==='series')reference(card,r,name);
      const target=row(card);
      if(r.kind==='uncertainty'){
        if(cols.length)choice(target,name+' sigma',options(cols.filter(c=>c.id!==r.column&&c.unit===r.unit)),r.sigma,key=>r.sigma=key);
        else bind(target,r,'sigma',name+' sigma','Uncertainty column ID');
        bind(target,r,'multiplier',name+' multiplier');
      }
      if(r.kind==='convergence')bind(target,r,'ratio',name+' ratio cap','Optional');
      else if(r.kind!=='series')bind(target,r,'expected',name+' expected',r.kind==='uncertainty'?'Fraction 0–1':r.unit);
      const tolerances=row(card);
      bind(tolerances,r,'atol',name+' absolute tolerance');
      bind(tolerances,r,'rtol',name+' relative tolerance','0');
      bind(tolerances,r,'minCoverage',name+' minimum coverage','1');
    }
    const tools=row(panel);
    button(tools,'Add rule',()=>{
      const port=ports[0],column=availableColumns(port)[0];
      if(!port)throw Error('Declare at least one output before adding a rule.');
      let i=1;while(state.rules.some(r=>r.id==='rule'+i))i++;
      state.rules.push({id:'rule'+i,kind:'statistic',output:port.id,column:column?.id??'',unit:column?.unit??'',metric:'mean',atol:0});
      draw();edit();
    });
    button(tools,'Edit rules JSON',()=>{
      state.raw=pretty(typedRules(state.rules));draw();edit();
    });
  }
  button(toolbar,'Browse controls',async()=>{
    const revision=ui.revision();
    const reply=await sessionCall({mode:'controls',revision});
    if(root.isConnected===false||ui.revision()!==revision)return;
    controls=reply.controls;
    references.replaceChildren();
    for(const c of controls){
      const details=section(references,c.name+' · '+c.id+' · '+c.total+' samples');
      el(details,'p',c.citation);
      el(details,'small',c.digest);
      el(details,'pre',pretty(c.table.columns));
    }
    draw();notice('Independent controls available under Reference series.');
  });
  button(toolbar,'Preview checks',async()=>{
    const revision=ui.revision(),definition=read();
    await sessionCall({mode:'validate',definition,revision});
    if(root.isConnected===false||revision!==ui.revision()||pretty(definition)!==pretty(read()))return;
    notice('Checked '+(definition.rules?.length??0)+' evidence rules and '+definition.checks.length+' scalar checks. Nothing ran.');
  });
  draw();
  return {draft:()=>state,read(){
    const rules=source();
    return rules.length||initial?rules:undefined;
  }};
}

const show=n=>typeof n==='number'?String(+n.toPrecision(12)):String(n??'Unavailable');
const fraction=n=>Number.isFinite(n)?show(n*100)+'%':'Unavailable';
const origins={user:'User check','user-reference':'User reference','independent-reference':'Independent reference'};
function renderChecks(el,host,assessment){
  host.replaceChildren();
  for(const c of assessment.checks){
    const item=el(host,'details','',c.passed?'sci-pass':'sci-fail');
    item.open=!c.passed;
    const label=[c.passed?'Pass':'Fail',c.testId,c.id,c.kind,c.metric,c.output+'.'+c.column,origins[c.origin]??origins.user];
    el(item,'summary',label.filter(Boolean).join(' · '));
    const d=c.details??{};
    const unit=c.kind==='uncertainty'?'':c.unit?' '+c.unit:'';
    el(item,'p','Actual '+show(c.actual)+unit+' · expected '+show(c.expected)+unit);
    const stats=[['Absolute tolerance',show(c.atol??0)],['Relative tolerance',show(c.rtol??0)]];
    if(d.total!==undefined)stats.push(['Usable',show(d.valid)+' / '+show(d.total)],
      ['Coverage',fraction(d.coverage)],['Minimum',fraction(d.minCoverage??c.minCoverage??1)],
      ['Missing',show(d.missing)],['Excluded',show(d.excluded)]);
    for(const key of ['error','tolerance','rmse','mae','bias','maxAbs','lastDelta','previousDelta','ratio','inside','normalizedRms'])
      if(Object.hasOwn(d,key))stats.push([key,show(d[key])]);
    const list=el(item,'dl','','sci-metrics');
    for(const [key,value] of stats){
      const cell=el(list,'div');el(cell,'dt',key);el(cell,'dd',value);
    }
    if(d.reason)el(item,'p',d.reason,'sci-warn');
    if(d.worst){
      const {row,time,actual,expected,delta}=d.worst;
      el(item,'p',['Largest discrepancy at row '+row+' (from 0)',Number.isFinite(time)?new Date(time).toISOString():null,
        'Actual '+show(actual),'Expected '+show(expected),'Δ '+show(delta)].filter(Boolean).join(' · '));
    }
    if(c.provenance?.citation||c.reference?.citation)el(item,'p',c.provenance?.citation??c.reference.citation);
    const details=el(item,'details');
    el(details,'summary','Rule, metrics and provenance');el(details,'pre',pretty(c));
  }
}

export function reviewEvidence(ui,panel,run,review,active){
  if(run.study)return;
  const {ctx:{el},button,row,notice,sessionCall}=ui;
  const area=el(panel,'div','','sci-evidence');
  const actions=row(area),status=el(area,'p','','sci-note');
  status.setAttribute('aria-live','polite');
  const host=el(area,'div');
  let verified,checkedAt;
  const verify=button(actions,'Verify saved outputs',async()=>{
    const revision=ui.revision();
    const current=()=>active()&&area.isConnected!==false&&ui.revision()===revision;
    verify.disabled=true;save.hidden=true;verified=undefined;
    status.textContent='Checking retained values…';
    try{
      const receipt=await sessionCall({mode:'verify',runId:run.id,revision});
      if(!current())return;
      verified=receipt;
      checkedAt=revision;
      const a=receipt.assessment,yes=a.checks.filter(c=>c.passed).length;
      status.textContent='Verified '+yes+' of '+a.checks.length+' checks · '+(a.current?'current rules':'archived rules');
      renderChecks(el,host,a);
      save.hidden=false;
      notice('Verification complete. Original run data is unchanged.');
    }catch(e){if(current()){status.textContent=e.message;throw e}}
    finally{verify.disabled=false}
  });
  button(actions,'Edit checks',()=>ui.editChecks(run,review.current));
  const save=button(actions,'Export verification',()=>{
    if(!verified||!active()||checkedAt!==ui.revision())throw Error('Verify this result before exporting.');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([pretty(verified)],{type:'application/json'}));
    a.download='verification-'+run.id.replace(/[^\w-]/g,'_')+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),15000);
  });
  save.hidden=true;
  renderChecks(el,host,review);
}
