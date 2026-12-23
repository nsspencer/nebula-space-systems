// A provider package is data only. Its operators are built-in scalar,
// time-series and signed threshold components. No user code is imported.
import {providerChannel,describeProvider} from './analysis-providers.mjs';
import {compileScalar} from './component-math.mjs';
import {checkFormula,scaledFormula,conversionFactor,checkCoordinateInputs,unitInfo,coordinateContext} from './studio-units.mjs';
import {measurementAt} from './measurement-data.mjs';
import {snapshot} from './scenario-contract.mjs';
import {localSha256} from './local-sha256.mjs';
// v2 is a composition format. Its data can create only checked providers,
// editable numeric constants and styled reports. No evaluation hooks or URLs.
const str={type:'string',pattern:'\\S'},number={type:'number'},bool={type:'boolean'};
const utc={type:'integer',minimum:-8640000000000000,maximum:8640000000000000};
const id={type:'string',pattern:'^(?!(?:point|sat|coverage|output):)(?!(?:__proto__|prototype|constructor)$)[\\w-][\\w:.-]{0,120}$'};
const record=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const array=(items,minItems=0)=>({type:'array',items,minItems});
const dict=schema=>({type:'object',properties:{},additionalProperties:schema});
const one=(...values)=>({type:'string',enum:values});
const pair=(x,y)=>({type:'array',prefixItems:[x,y],minItems:2,maxItems:2});
const relation=one('gte','lte'),ports=dict(str),ids=dict(id);
const fixed={id,name:str,unit:str,frame:str,from:utc,until:utc};
const constraint=record({...fixed,value:id,relation,threshold:number},['id','value','unit','relation','threshold']);
const provider=(kind,fields,required)=>record({...fixed,kind:{const:kind},...fields},['kind','id','unit',...required]);
const style=record({label:str,color:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},
  digits:{type:'integer',minimum:0,maximum:15},notation:one('fixed','significant','scientific'),
  stroke:one('line','points','dash','step','both','auto'),weight:{type:'number',minimum:.5,maximum:6},scale:pair(number,number)},[]);
const scalarStats=['min','max','mean','rms','initial','final'];
const eventStats=['count','duration','coverage','longest','longestGap'];
const visualization=record({id,name:str,channels:{...array(id,1),uniqueItems:true},stepSeconds:{type:'number',minimum:.1,maximum:86400},
  display:one('line','points','bars','live','table'),x:id,overlay:bool,threshold:number,styles:dict(style)},
  ['id','name','channels','stepSeconds']);
export const compositionSchema={
  $schema:'https://json-schema.org/draft/2020-12/schema',
  ...record({
    format:{const:'orbital-field-extension'},version:{const:2},source:str,revision:str,from:utc,until:utc,
    inputs:dict(record({type:{const:'scalar'},unit:str,frame:str},['type','unit'])),
    parameters:array(record({id,name:str,value:number,unit:str},['id','value','unit'])),
    providers:array({oneOf:[
      provider('series',{samples:array({anyOf:[pair(utc,{type:['number','null']}),
        {type:'array',prefixItems:[utc,{type:'null'},one('excluded')],minItems:3,maxItems:3}]},1),interpolation:one('linear','hold','nearest','exact'),
        gapSeconds:{type:'number',minimum:0}},['samples']),
      provider('formula',{formula:str,refs:ids},['formula','refs']),
      provider('event',{value:id,relation,threshold:number},['value','relation','threshold'])]}),
    models:array(record({id,ports,formula:str,unit:str,frame:str},['id','ports','formula','unit'])),
    instances:array(record({id,name:str,model:id,refs:ids},['id','model','refs'])),
    constraints:array(constraint),
    objectives:array(record({node:id,stat:one(...scalarStats,...eventStats),direction:one('min','max'),relation,threshold:number},['node','stat','direction'])),
    visualizations:array(visualization)
  },['format','version','source','revision','from','until'])
};


// Validate the closed package grammar in this worker. Keep this bounded
// subset independent of the much larger Studio command catalog.
function shape(v,s,path){
  const fail=why=>{throw Error(path+' · '+why)};
  if(s.oneOf){
    const branch=s.oneOf.find(k=>k.properties.kind.const===v?.kind);
    if(!branch)fail('Unknown provider kind.');
    return shape(v,branch,path);
  }
  if(s.anyOf){
    // Series samples are disjoint tuple variants, selected by arity.
    const branch=s.anyOf.find(k=>Array.isArray(v)&&k.prefixItems?.length===v.length);
    if(!branch)fail('Invalid sample. Use [UTC ms, value] or [UTC ms, null, "excluded"].');
    return shape(v,branch,path);
  }
  const type=v===null?'null':Array.isArray(v)?'array':typeof v;
  if(s.type&&!(s.type==='integer'?Number.isSafeInteger(v):[s.type].flat().includes(type)))fail('Expected '+s.type+'.');
  if(('const' in s&&s.const!==v)||(s.enum&&!s.enum.includes(v)))fail('Unsupported value.');
  if(s.pattern&&!new RegExp(s.pattern).test(v))fail('Invalid string.');
  if(type==='number'&&(v<s.minimum||v>s.maximum))fail('Number is out of range.');
  if(type==='array'){
    if(v.length<s.minItems||v.length>s.maxItems)fail('Invalid list length.');
    if(s.uniqueItems&&new Set(v).size!==v.length)fail('Duplicate values.');
    v.forEach((item,i)=>shape(item,s.prefixItems?.[i]??s.items,path+'['+i+']'));
  }else if(type==='object'){
    for(const key of s.required??[])if(!Object.hasOwn(v,key))fail('Missing '+key+'.');
    for(const [key,item] of Object.entries(v)){
      const next=Object.hasOwn(s.properties,key)?s.properties[key]:s.additionalProperties;
      if(!next)fail('Unknown field '+key+'.');
      shape(item,next,path+'.'+key);
    }
  }
}

function validName(name,field,max=100){
  check(name.length<=max&&!/[\x00-\x1f]/.test(name),'Use a short printable '+field+'.');
}
function checkedUnit(unit){
  validName(unit,'unit',24);
  unitInfo(unit);
  return unit;
}
function exactKeys(ports,refs,instance){
  const missing=Object.keys(ports).filter(k=>!Object.hasOwn(refs,k));
  const extra=Object.keys(refs).filter(k=>!Object.hasOwn(ports,k));
  check(!missing.length&&!extra.length,'Check ports on '+instance+'. Missing ['+missing+'], extra ['+extra+'].');
}
function expandComposition(data){
  shape(snapshot(data),compositionSchema,'package');
  const {source,revision,from,until,inputs={},parameters=[],models=[],instances=[],constraints=[],objectives=[],visualizations=[]}=data;
  validName(source,'source');validName(revision,'revision',50);
  const providers=[...(data.providers??[])],definitions=new Map();
  const units=new Map(Object.entries(inputs).map(([key,v])=>[key,checkedUnit(v.unit)]));
  const event=new Set(),claimed=new Set(units.keys());
  function reserve(item){
    check(!claimed.has(item.id),'Duplicate extension ID '+item.id+'.');
    claimed.add(item.id);
    if(item.name)validName(item.name,'name');
  }
  for(const model of models){
    check(!definitions.has(model.id),'Duplicate model '+model.id+'.');
    check(model.frame==null||model.frame==='Scalar'||coordinateContext(model.frame),'Unknown frame on '+model.id+'.');
    for(const unit of Object.values(model.ports))checkedUnit(unit);
    checkFormula(model.formula,model.ports,checkedUnit(model.unit));
    definitions.set(model.id,model);
  }
  for(const row of instances){
    const model=definitions.get(row.model);
    check(model,'Unknown model '+row.model+' on '+row.id+'.');
    exactKeys(model.ports,row.refs,row.id);
    providers.push({id:row.id,name:row.name??row.id,kind:'formula',unit:model.unit,
      frame:model.frame??'Scalar',refs:row.refs,formula:model.formula});
  }
  for(const c of constraints)providers.push({...c,kind:'event'});
  for(const row of [...parameters,...providers]){
    reserve(row);
    if(row.kind==='event')event.add(row.id);
    else units.set(row.id,checkedUnit(row.unit));
  }
  check(providers.length,'Provide at least one series, formula, model instance or event.');
  for(const row of instances){
    for(const [port,ref] of Object.entries(row.refs)){
      check(units.has(ref),'Missing scalar '+ref+' on '+row.id+'.');
      try{conversionFactor(units.get(ref),definitions.get(row.model).ports[port]);}
      catch(e){throw Error(row.id+'.'+port+' · '+e.message)}
    }
  }
  const measures=new Set();
  for(const m of objectives){
    check((event.has(m.node)||units.has(m.node))&&!Object.hasOwn(inputs,m.node),'Select a package output for '+m.node+'.');
    check((event.has(m.node)?eventStats:scalarStats).includes(m.stat),'Invalid statistic '+m.stat+' for '+m.node+'.');
    check((m.relation!=null)===(m.threshold!=null),'Supply both relation and threshold on '+m.node+'.');
    const key=m.node+' '+m.stat;
    check(!measures.has(key),'Duplicate objective '+key+'.');measures.add(key);
  }
  for(const view of visualizations){
    reserve(view);
    const cols=new Set(view.channels);
    for(const name of cols)check(event.has(name)||units.has(name),'Unknown report channel '+name+'.');
    if(view.x)check(cols.has(view.x)&&units.has(view.x)&&cols.size>1,'Choose one scalar X and at least one Y channel.');
    if(view.display==='bars')check(view.channels.every(k=>event.has(k)),'Bars require event channels.');
    for(const [name,style] of Object.entries(view.styles??{})){
      check(cols.has(name),'Style refers to missing channel '+name+'.');
      if(style.label)validName(style.label,'series label');
      check(style.digits!==0||['fixed','scientific'].includes(style.notation),'Use positive significant digits on '+name+'.');
      if(style.scale)check(style.scale[0]<style.scale[1]&&Number.isFinite(style.scale[1]-style.scale[0]),'Use increasing scale limits on '+name+'.');
    }
  }
  return {providers,composition:{parameters,models,instances,objectives,visualizations}};
}

function reportCommands(views,action,bindings){
  const target=k=>Object.hasOwn(bindings,k)?bindings[k]:k;
  return views.map(({id,name,channels,stepSeconds,display='line',x,overlay=false,threshold,styles={}})=>{
    const resolved=channels.map(target);
    check(new Set(resolved).size===resolved.length,'Two report channels on '+id+' resolve to the same object.');
    const columns=Object.fromEntries(Object.entries(styles).map(([k,v])=>[target(k),v]));
    const chart={display:display==='table'?'line':display,overlay,columns,...(x&&{x:target(x)}),...(threshold!=null&&{threshold})};
    return {action,id,kind:'report',spec:{name,channels:resolved,stepSeconds,view:display==='table'?'table':'plot',chart}};
  });
}

const check=(ok,why)=>{if(!ok)throw Error(why)};
const bytes=text=>new TextEncoder().encode(text);
const valid=id=>typeof id==='string'&&/^[\w-][\w:.-]{0,120}$/.test(id)&&!['constructor','prototype','__proto__'].includes(id);
function fields(data,names){
  check(data&&Object.getPrototypeOf(data)===Object.prototype,'Supply a JSON object.');
  for(const key of Object.keys(data))check(names.includes(key),'Unsupported package field '+key+'.');
}
export function readExtension(text){
  const data=typeof text==='string'?JSON.parse(text):text;
  const isComposition=data?.version===2;
  if(!isComposition)fields(data,['format','version','source','revision','from','until','providers','inputs']);
  check(data.format==='orbital-field-extension'&&(data.version===1||isComposition),'Unsupported package format or version.');
  const {from,until,source,revision,inputs={}}=data;
  const {providers,composition}=isComposition?expandComposition(data):data;
  check(Number.isSafeInteger(from)&&Number.isSafeInteger(until)&&from<=until,'Set a nonempty package validity in UTC milliseconds.');
  check(Array.isArray(providers)&&providers.length,'Add at least one provider.');
  check(inputs&&Object.getPrototypeOf(inputs)===Object.prototype,'Declare named scalar inputs by object ID.');
  for(const [id,port] of Object.entries(inputs)){
    fields(port,['unit','frame','type']);
    check(valid(id)&&port.type==='scalar'&&typeof port.unit==='string','Each external input needs a scalar ID and unit.');
    check(port.frame==null||port.frame==='Scalar'||coordinateContext(port.frame),'Unknown frame on '+id+'.');
    unitInfo(port.unit);
  }
  const nodes=new Map(),users=new Map(),pending=new Map(),ready=[];
  for(const {id,name,unit,value} of composition?.parameters??[]){
    nodes.set(id,{id,name:name??id,op:'constant',type:'scalar',params:{value,unit},refs:{}});
  }
  for(const entry of providers){
    const id=entry?.id;
    check(valid(id)&&!/^(?:point|sat|coverage|output):/.test(id)&&!nodes.has(id)&&!Object.hasOwn(inputs,id),'Duplicate or invalid provider ID '+id+'.');
    check(!Object.hasOwn(entry,'source')&&!Object.hasOwn(entry,'revision'),'Declare source and revision on the package.');
    const spec={frame:'Scalar',from,until,...entry,source,revision};
    check(spec.from>=from&&spec.until<=until,id+' exceeds package validity.');
    nodes.set(id,providerChannel(spec));
  }
  for(const [id,n] of nodes){
    const refs=new Set(Object.values(n.refs));
    let degree=0;
    for(const ref of refs){
      if(Object.hasOwn(inputs,ref))continue;
      check(nodes.has(ref),'Unknown scalar input '+ref+' on '+id+'.');
      check(nodes.get(ref).type==='scalar','Use a scalar input for '+id+'.');
      if(!users.has(ref))users.set(ref,[]);
      users.get(ref).push(id);degree++;
    }
    pending.set(id,degree);
    if(!degree)ready.push(id);
  }
  for(let i=0;i<ready.length;i++)for(const id of users.get(ready[i])??[]){
    pending.set(id,pending.get(id)-1);
    if(!pending.get(id))ready.push(id);
  }
  check(ready.length===nodes.size,'Circular provider references.');
  return {source,revision,from,until,inputs,nodes,order:ready,...(composition&&{composition})};
}
export function compileExtension(data,{scenarioStart,previewTime,bindings={},action='insert'}={},progress=()=>{}){
  check(['insert','replace'].includes(action),'Choose insert or replace.');
  check(bindings&&Object.getPrototypeOf(bindings)===Object.prototype,'Bind each input alias to a scenario object ID.');
  const {source,revision,from,until,inputs,nodes,order,composition}=readExtension(data);
  const time=previewTime??from,start=scenarioStart??from;
  check(Number.isSafeInteger(time)&&Number.isSafeInteger(start),'Use UTC milliseconds for preview.');
  const units=new Map(),values=new Map(),ranges=new Map(),commands=[],preview=[],unbound=[];
  const targetId=id=>Object.hasOwn(bindings,id)?bindings[id]:id;
  const reserved=new Set([...nodes.keys(),...(composition?.visualizations??[]).map(v=>v.id)]);
  for(const [id,port] of Object.entries(inputs)){
    const target=targetId(id);
    check(valid(target)&&!reserved.has(target),'Check the scenario binding for '+id+'.');
    units.set(id,port.unit);values.set(id,null);nodes.set(id,{id,type:'scalar',external:{frame:port.frame??'Scalar'}});
    ranges.set(id,[from,until]);unbound.push({id,target,unit:port.unit,frame:port.frame??'Scalar'});
    commands.push({action:'requireInput',id:target,unit:port.unit,frame:port.frame??'Scalar'});
  }
  for(const key of Object.keys(bindings))check(Object.hasOwn(inputs,key),'Undeclared external input '+key+'.');
  for(const [i,id] of order.entries()){
    if(i%32===0)progress((i+1)/order.length);
    const node=nodes.get(id);
    if(node.op==='constant'){
      const {op,name,params}=node;
      commands.push({action,kind:'component',id,spec:{op,name,params}});
      units.set(id,params.unit);values.set(id,params.value);ranges.set(id,[from,until]);
      preview.push({id,name,type:'parameter',unit:params.unit,value:params.value});
      continue;
    }
    const {id:_,...spec}=describeProvider(node),refs=node.refs;
    let a=spec.from,b=spec.until,value=null;
    try{
      for(const key of Object.values(refs)){
        const r=ranges.get(key);a=Math.max(a,r[0]);b=Math.min(b,r[1]);
      }
      checkCoordinateInputs(node,nodes);
      if(spec.kind==='series'){
        a=Math.max(a,spec.samples[0][0]);b=Math.min(b,spec.samples.at(-1)[0]);
        value=measurementAt(spec.samples,time,spec);
      }else if(spec.kind==='formula'){
        const args=Object.entries(refs),plan=checkFormula(spec.formula,Object.fromEntries(args.map(([k,v])=>[k,units.get(v)])),spec.unit);
        const fn=scaledFormula(compileScalar(spec.formula,Object.keys(refs)),plan);
        if(args.every(([,key])=>values.get(key)!=null))value=fn({t:(time-start)/1000,...Object.fromEntries(args.map(([k,v])=>[k,values.get(v)]))});
        spec.refs=Object.fromEntries(args.map(([k,v])=>[k,targetId(v)]));
      }else{
        const factor=conversionFactor(units.get(spec.value),spec.unit),x=values.get(spec.value);
        if(x!=null)value=spec.relation==='gte'?x*factor>=spec.threshold:x*factor<=spec.threshold;
        spec.value=targetId(spec.value);
      }
      check(a<=b,'Input validity intervals have no common epoch.');
      if(time<a||time>b)value=null;
      units.set(id,spec.unit);values.set(id,value);ranges.set(id,[a,b]);
      commands.push({action,kind:'provider',id,spec});
      preview.push({id,name:spec.name,type:node.type,unit:node.type==='condition'?'boolean':spec.unit,from:a,until:b,value});
    }catch(error){throw Error(id+' · '+error.message)}
  }
  let metadata={};
  if(composition){
    const {visualizations,objectives,models,instances}=composition;
    const reports=reportCommands(visualizations,action,bindings);
    for(const row of reports)commands.push(row);
    metadata={version:2,objectives,models,instances,reports:reports.map(r=>r.id),
      packageSha256:localSha256(bytes(JSON.stringify(typeof data==='string'?JSON.parse(data):data)))};
  }
  const document={version:1,commands},sha256=localSha256(bytes(JSON.stringify(document)));
  return {source,revision,time,document,sha256,preview,unbound,...metadata};
}

// Reverse adapter for common editable graph objects. A command retains
// references by ID, allowing independent bindings in another scenario.
export function commandFor(item,action='insert'){
  check(['insert','replace'].includes(action),'Choose insert or replace.');
  const {id,record,point}=item;
  let kind,spec;
  if(point){
    check(point.id,'Give the station a stable ID before copying it.');
    kind='point';const {id:_,...p}=point;spec=p;
  }else if(record){
    const d=record[16];
    check(d?.kind==='ideal'&&!d.samples&&d.insertion==null,'Use a designed orbit without ascent samples.');
    kind='vehicle';
    const {definition,propagator,forces,sequence,model,attitude,color,busRateDegS,busAcceleration,busStepSeconds,busEpoch,attitudeProgram,solarReference}=d;
    check(definition,'Save an orbital definition before copying this legacy design.');
    spec={kind:'ideal',name:record[1],epoch:record[2],definition,propagator,forces,sequence,model,attitude,color,busRateDegS,busAcceleration,busStepSeconds,busEpoch,attitudeProgram,solarReference};
  }else if(item.external){
    kind='provider';const {id:_,...p}=describeProvider(item);spec=p;
  }else if(item.type==='coverage'){
    kind='coverage';const {id:_,...p}=item.definition;spec=p;
  }else if(['report','grid','group'].includes(item.type)&&!item.owner){
    kind=item.type;const {id:_,type,...p}=item;spec=p;
  }else if(item.op&&!item.owner&&!item.relationship&&!item.chain&&!item.device&&!item.live&&!item.downlink&&!item.origin&&
      !item.inheritConstraints&&!item.limitOwner&&!item.sampleSource&&!item.hardware){
    kind='component';const {op,name,refs,params}=item;spec={op,name,refs,params};
  }else throw Error('Choose a designed orbit, point, standard component, coverage, report, grid or external provider.');
  return snapshot({version:1,commands:[{action,kind,id,spec}]});
}
