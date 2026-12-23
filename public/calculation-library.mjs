// Reusable calculations contain a closed, topologically ordered copy of the
// selected expressions. Only binding roles travel between scenarios. Never
// serialize the scenario, orbit records, receiver coordinates or output samples.
import {operations,validateComponent} from './components.mjs';
import {newId} from './scenario-contract.mjs';

const types={satellite:'Spacecraft',point:'Location',scalar:'Scalar',vector:'Vector',condition:'Condition',interval:'Interval'};
const bodies=['earth','sun','moon'];
const kind='orbital-field.calculation';
const storageKey='orbital-field.calculation-tools.v1';
const byteLimit=1024*1024;
const check=(ok,message)=>{if(!ok)throw new Error(message);};
const fields=(value,allowed)=>{
  check(value&&Object.getPrototypeOf(value)===Object.prototype&&
    Object.keys(value).every(k=>!['__proto__','constructor','prototype'].includes(k)&&(!allowed||allowed.includes(k))),
    'Unexpected fields in tool file.');
};
const title=(s,length=100)=>typeof s==='string'&&s.trim().length&&s.length<=length&&!/[\x00-\x1f]/.test(s);
const sameName=(a,b)=>a.trim().toLowerCase()===b.trim().toLowerCase();
const mapRefs=(refs,resolve)=>Object.fromEntries(Object.entries(refs).map(([key,id])=>[key,resolve(id,key)]));

// Validate imported files before they enter storage. A node may refer only to
// declared inputs, the three celestial bodies, or an earlier step. Component
// validation shares the safe expression parser and operation schemas with Studio.
export function validateTool(tool) {
  fields(tool,['kind','version','name','description','inputs','nodes','outputs','stepSeconds']);
  check(tool.kind===kind&&tool.version===1,'Choose a Nebula Space Systems calculation tool JSON file.');
  check(title(tool.name)&&typeof tool.description==='string'&&tool.description.length<=400,'Give the tool a name of up to 100 characters and a short description.');
  const {inputs,nodes,outputs,stepSeconds}=tool;
  check(Array.isArray(inputs)&&Array.isArray(nodes)&&nodes.length,'Check the tool inputs and calculations.');
  check(Array.isArray(outputs)&&outputs.length&&new Set(outputs).size===outputs.length,'Select at least one output. Choose different outputs for each result.');
  check(stepSeconds==null||Number.isFinite(stepSeconds)&&stepSeconds>=.1&&stepSeconds<=86400,'Invalid sampling interval.');
  const objects=new Map(bodies.map(id=>[id,{id,type:'body'}]));
  const names=new Set();
  for(const [i,input] of inputs.entries()) {
    fields(input,['id','type','name','unit']);
    check(input.id==='input'+(i+1)&&typeof input.type==='string'&&Object.hasOwn(types,input.type)&&typeof input.unit==='string'&&input.unit.length<=128&&!/[<>\x00-\x1f]/.test(input.unit),'Invalid input definition.');
    check(title(input.name)&&!names.has(input.name.trim().toLowerCase()),'Give each input a distinct name.');
    names.add(input.name.trim().toLowerCase());
    objects.set(input.id,{...input,params:{unit:input.unit}});
  }
  for(const [i,n] of nodes.entries()) {
    fields(n,['id','op','name','refs','params']);
    check(n.id==='step'+(i+1)&&title(n.name)&&typeof n.op==='string'&&Object.hasOwn(operations,n.op),'Invalid calculation in tool.');
    fields(n.refs);fields(n.params);
    check(Object.values(n.refs).every(id=>objects.has(id)),'Missing or circular tool input.');
    check(Object.values(n.params).every(v=>Number.isFinite(v)||typeof v==='string'),'Use only text and numbers for calculation parameters.');
    objects.set(n.id,validateComponent(n,objects));
  }
  check(outputs.every(id=>objects.get(id)?.op),'Unknown output in tool.');
  const used=new Set(outputs);
  for(const n of nodes.slice().reverse()) {
    check(used.has(n.id),'Tool includes an unused calculation.');
    Object.values(n.refs).forEach(id=>used.add(id));
  }
  check(inputs.every(i=>used.has(i.id)),'Tool includes an unused input.');
  return tool;
}

function extract(graph,source,{name,description='',expose=[],labels={}}={}) {
  const entry=graph.items.get(source);
  const ids=entry?.channels??(Array.isArray(source)?source:[source]);
  check(ids.length&&ids.every(id=>graph.items.get(id)?.op),'Select one or more calculations or a report first.');
  const boundary=new Set(expose);
  const aliases=new Map(),nodes=[],inputs=[],original=[],names=new Set();
  function copy(id,role) {
    if(aliases.has(id))return aliases.get(id);
    const n=graph.items.get(id);
    if(n.type==='body')return id;
    if(!n.op||boundary.has(id)&&!ids.includes(id)) {
      const alias='input'+(inputs.length+1);
      const base=n.op?n.name:role||types[n.type];
      const label=uniqueName(base,names);
      original.push(id);
      inputs.push({id:alias,name:Object.hasOwn(labels,id)?labels[id].trim():label,type:n.type,unit:n.op?graph.unit(id):''});
      aliases.set(id,alias);
      return alias;
    }
    const schema=operations[n.op];
    const refs=mapRefs(n.refs??{},(dep,key)=>copy(dep,schema.slots.find(slot=>slot.key===key)?.label??key));
    const alias='step'+(nodes.length+1);
    nodes.push({id:alias,name:n.name,op:n.op,params:{...n.params},refs});
    aliases.set(id,alias);
    return alias;
  }
  const outputs=ids.map(id=>copy(id));
  const tool=validateTool({kind,version:1,name:(name??entry?.name??graph.items.get(ids[0]).name).trim(),
    description:description.trim(),inputs,nodes,outputs,stepSeconds:entry?.stepSeconds??null});
  return {tool,original};
}
export const extractTool=(graph,source,options)=>extract(graph,source,options).tool;

function accepts(graph,input,n) {
  return n?.type===input.type&&(!input.unit||input.unit===graph.unit(n.id));
}

// Different insertions can be compared in the same plot. The builder presents
// human-readable channel names, so avoid indistinguishable copies.
function uniqueName(base,taken) {
  let name=base;
  for(let i=2;taken.has(name.toLowerCase());i++)name=base.slice(0,94)+' '+i;
  taken.add(name.toLowerCase());
  return name;
}

// Use fresh IDs on every insertion, even when two copies bind the same objects.
// Keep every step editable and share common upstream values across the outputs.
export function instantiateTool(graph,data,bindings={},overrides={}) {
  const tool=validateTool(data);
  const objects=new Map(graph.objects);
  const names=new Set([...objects.values()].map(n=>n.name.toLowerCase()));
  const aliases=new Map(bodies.map(id=>[id,id]));
  for(const input of tool.inputs) {
    const id=bindings[input.id];
    check(accepts(graph,input,objects.get(id)),'Choose a compatible '+input.name+'.');
    aliases.set(input.id,id);
  }
  const prefix='calc-'+newId().slice(0,12)+'-';
  const nodes=tool.nodes.map(step=>{
    const id=prefix+step.id;
    const params={...step.params,...overrides[step.id]};
    const refs=mapRefs(step.refs,key=>aliases.get(key));
    const node=validateComponent({...step,id,name:uniqueName(step.name,names),params,refs},objects);
    aliases.set(step.id,id);objects.set(id,node);
    return node;
  });
  const outputs=tool.outputs.map(id=>aliases.get(id));
  const name=uniqueName(tool.name,new Set(graph.lab.reports.map(r=>r.name.toLowerCase())));
  const reports=outputs.length===1&&tool.stepSeconds==null?[]:[
    {id:prefix+'report',name,channels:outputs,stepSeconds:tool.stepSeconds??30}
  ];
  return {nodes,reports,outputs,channels:outputs,name,id:reports[0]?.id??outputs[0]};
}

export function parseTool(json) {
  check(typeof json==='string'&&new TextEncoder().encode(json).length<=byteLimit,'Choose a tool JSON file up to 1 MB.');
  let data;
  try{data=JSON.parse(json);}catch{throw new Error('This file is not valid JSON.');}
  return validateTool(data);
}

export function readTools(storage=localStorage) {
  const tools=JSON.parse(storage.getItem(storageKey)??'[]');
  check(Array.isArray(tools),'Invalid saved library.');
  return tools.map(validateTool);
}
export function saveTool(tool,storage=localStorage) {
  validateTool(tool);
  const tools=readTools(storage);
  check(!tools.some(t=>sameName(t.name,tool.name)),'A tool with this name already exists. Choose another name.');
  check(new TextEncoder().encode(JSON.stringify(tool,null,2)).length<=byteLimit,'Choose fewer calculations for a tool under 1 MB.');
  try {storage.setItem(storageKey,JSON.stringify([tool,...tools]));}
  catch {throw new Error('Browser storage is full or unavailable. Export the tool as JSON to keep a copy.');}
}
function removeTool(tool) {
  const tools=readTools();
  const index=tools.findIndex(t=>JSON.stringify(t)===JSON.stringify(tool));
  check(index>=0,'The library changed in another tab. Reopen it to review.');
  tools.splice(index,1);
  localStorage.setItem(storageKey,JSON.stringify(tools));
}

function el(host,tag,text,cls) {
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  host.append(n);
  return n;
}
function field(host,label,name,value='',maxLength=100) {
  const row=el(host,'label',label);
  const input=el(row,'input');
  Object.assign(input,{name,value,maxLength,type:'text',autocomplete:'off'});
  return input;
}
function details(host,label,cls) {
  const d=el(host,'details');
  el(d,'summary',label);
  return el(d,'div',null,cls);
}
function exportTool(tool) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(tool,null,2)],{type:'application/json'}));
  a.download=(tool.name.replace(/[^\w.-]+/g,'-')||'calculation')+'.tool.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
const count=(n,what)=>n+' '+what+(n===1?'':'s');
const describe=input=>types[input.type]+(input.unit?' · '+input.unit:'');
const stepLabel=n=>operations[n.op].label;
const steps=tool=>count(tool.nodes.length,'calculation')+' · '+count(tool.outputs.length,'output');
function summary(host,tool) {
  const chips=el(host,'div',null,'ct-chips');
  el(chips,'small','Outputs');
  const labels=new Map([...tool.nodes,...tool.inputs].map(n=>[n.id,n.name]));
  for(const id of tool.outputs)el(chips,'span',labels.get(id));
  const preview=details(host,'Inspect '+count(tool.nodes.length,'calculation'),'ct-steps');
  for(const n of tool.nodes) {
    const row=el(preview,'div');
    el(row,'strong',n.name);
    const inputs=Object.entries(n.refs).map(([key,id])=>key+' → '+(labels.get(id)??id));
    const params=Object.entries(n.params).map(([key,value])=>key+' = '+value);
    el(row,'span',[stepLabel(n),...inputs,...params].join('   ·   '));
  }
}

export function showLibrary(host,{graph,source,selected,onUse,onSaved,onBack,accept}) {
  host.replaceChildren();
  const root=el(host,'div',null,'ct-tools');
  const top=el(root,'div',null,'ct-head');
  const body=el(root,'div',null,'ct-body');
  const status=el(root,'div',null,'ct-status');
  status.setAttribute('role','status');
  const actions=el(root,'div',null,'ct-actions');
  function safe(fn) {
    return async event=>{
      status.textContent='';
      try {await fn(event);}
      catch(error){status.textContent=error.message;status.scrollIntoView({block:'nearest'});}
    };
  }
  function button(row,label,key,fn) {
    const b=el(row,'button',label);
    b.type='button';b.dataset.tool=key;b.onclick=safe(fn);
    return b;
  }
  function start(title,back=onBack) {
    for(const n of [top,body,status,actions])n.replaceChildren();
    if(back)button(top,'← Back','back',back);
    el(top,'strong',title);
    root.parentElement.scrollTop=0;
  }
  function save() {
    start('Save as tool');
    const {tool}=extract(graph,source);
    const fields=el(body,'div',null,'ct-fields');
    const name=field(fields,'Tool name','toolName',tool.name);
    const notes=field(fields,'Description · optional','description','',400);
    notes.placeholder='What does this calculate?';
    el(body,'p','Reuse these calculations in any scenario. Name each input for its role. Spacecraft orbits and location coordinates stay in the scenario.');
    const inputs=el(body,'div',null,'ct-fields');
    const options=el(body,'div');
    const preview=el(body,'div');
    const expose=new Set(),labels=Object.create(null);
    function fresh() {return extract(graph,source,{expose});}
    const ids=graph.items.get(source)?.channels??(Array.isArray(source)?source:[source]);
    const upstream=new Set();
    for(const id of ids)graph.walk(id,graph.inputs,upstream);
    const choices=[...upstream].map(id=>graph.items.get(id)).filter(n=>n.op&&!ids.includes(n.id));
    const boxes=new Map();
    if(choices.length) {
      const list=details(options,'Use existing calculations as inputs','ct-bind');
      el(list,'p','Check a step to supply its value from the destination scenario. Unchecked steps are copied with their inputs.');
      for(const n of choices) {
        const row=el(list,'label');
        const box=el(row,'input');
        box.type='checkbox';box.value=n.id;
        boxes.set(n.id,box);
        el(row,'span',n.name);
        el(row,'small',stepLabel(n));
        box.onchange=safe(()=>{if(box.checked)expose.add(n.id);else expose.delete(n.id);render();});
      }
    }
    function render() {
      const {tool,original}=fresh();
      inputs.replaceChildren();preview.replaceChildren();
      const used=new Set();
      function visit(id) {
        if(used.has(id))return;
        used.add(id);
        if(!expose.has(id))for(const dep of graph.inputs.get(id)??[])visit(dep);
      }
      ids.forEach(visit);
      for(const [id,box] of boxes)box.disabled=!used.has(id);
      if(!original.length)el(inputs,'p','All inputs come from the tool or from Earth, Sun and Moon.');
      for(const [i,id] of original.entries()) {
        const input=tool.inputs[i],n=graph.items.get(id);
        const title=describe(input)+' · '+n.name;
        const f=field(inputs,title,input.id,labels[id]??input.name);
        f.oninput=()=>{labels[id]=f.value;};
      }
      summary(preview,tool);
    }
    render();
    const collect=()=>extractTool(graph,source,{name:name.value,description:notes.value,expose,labels});
    button(actions,'Export JSON','export',()=>exportTool(collect()));
    button(actions,'Save tool','save',async()=>{
      const saved=collect();
      saveTool(saved);
      if(onSaved)await onSaved(saved);else browse();
    });
    name.select();
  }
  function bind(tool) {
    start(tool.name,browse);
    if(tool.description)el(body,'p',tool.description);
    const list=el(body,'div',null,'ct-fields');
    const selectors={},taken=new Set(),overrides={};
    let missing=false;
    for(const input of tool.inputs) {
      const label=el(list,'label',input.name+' · '+describe(input));
      const pick=el(label,'select');
      selectors[input.id]=pick;pick.name=input.id;
      const rows=[...graph.objects.values()].filter(n=>accepts(graph,input,n));
      for(const n of rows)pick.add(new Option(n.name,n.id));
      const choice=rows.find(n=>n.id===selected&&!taken.has(n.id))??rows.find(n=>!taken.has(n.id));
      if(choice){pick.value=choice.id;taken.add(choice.id);}
      else if(!rows.length) {
        pick.add(new Option('Missing input',''));pick.disabled=true;missing=true;
        el(label,'small','Add a matching '+describe(input).toLowerCase()+' first.');
      } else {
        pick.add(new Option('Choose an input',''),0);pick.value='';
      }
    }
    const numbers=tool.nodes.flatMap(n=>operations[n.op].params.filter(f=>f.type==='number').map(f=>[n,f]));
    if(numbers.length) {
      const params=details(body,'Adjust numeric parameters','ct-fields');
      for(const [n,f] of numbers) {
        const v=field(params,n.name+' · '+f.label,n.id+'-'+f.key,n.params[f.key]??f.default);
        v.type='number';v.step='any';
        if(f.min!=null)v.min=f.min;
        if(f.max!=null)v.max=f.max;
        v.oninput=()=>{(overrides[n.id]??={})[f.key]=v.valueAsNumber;};
      }
    }
    summary(body,tool);
    let output;
    if(accept) {
      const field=el(body,'label','Use this output');
      output=el(field,'select');output.name='chosenOutput';
      tool.outputs.forEach((id,index)=>{
        const node=tool.nodes.find(n=>n.id===id);
        if(accept.includes(operations[node.op].type))output.add(new Option(node.name,String(index)));
      });
      if(!output.length) {
        missing=true;
        el(body,'p','Choose a tool with a compatible output type ('+accept.join(' or ')+').');
      }
    }
    el(body,'p','Adds an editable copy to this scenario. Changes to the copy leave the saved tool intact.');
    button(actions,'Export JSON','export',()=>exportTool(tool));
    const add=button(actions,'Add to builder','add',async()=>{
      const bindings=Object.fromEntries(Object.entries(selectors).map(([key,n])=>[key,n.value]));
      const result=instantiateTool(graph,tool,bindings,overrides);
      if(output)result.chosen=result.outputs[+output.value];
      add.disabled=true;
      try {await onUse(result);} finally {add.disabled=false;}
    });
    add.disabled=missing;
  }
  function browse() {
    start('Saved tools');
    const tools=readTools();
    const file=el(top,'input');file.type='file';file.accept='.json,application/json';file.hidden=true;
    button(top,'Import JSON','import',()=>file.click());
    file.onchange=safe(async()=>{
      const incoming=file.files[0];
      if(!incoming)return;
      file.value='';
      check(incoming.size<=byteLimit,'Choose a tool JSON file up to 1 MB.');
      const tool=parseTool(await incoming.text());
      const base=tool.name;
      for(let i=2;tools.some(t=>sameName(tool.name,t.name));i++)tool.name=base.slice(0,94)+' '+i;
      saveTool(tool);bind(tool);
    });
    if(!tools.length) {
      el(body,'p','Save a calculation or a set of outputs as a tool, then choose new inputs in any scenario. You can also import a tool JSON file.');
      return;
    }
    const search=el(body,'input');search.type='search';search.placeholder='Search by name, purpose or operation…';
    search.setAttribute('aria-label','Search saved tools');
    const rows=el(body,'div',null,'ct-cards');
    function filter() {
      rows.replaceChildren();
      const q=search.value.trim().toLowerCase();
      for(const tool of tools) {
        if(q&&![tool.name,tool.description,...tool.nodes.flatMap(n=>[n.name,stepLabel(n)])].join(' ').toLowerCase().includes(q))continue;
        const card=el(rows,'div',null,'ct-card');
        const choose=button(card,null,'choose',()=>bind(tool));
        el(choose,'strong',tool.name+' →');
        if(tool.description)el(choose,'span',tool.description);
        el(choose,'small',count(tool.inputs.length,'input')+' · '+steps(tool));
        const controls=el(card,'div',null,'ct-row');
        button(controls,'Export JSON','export',()=>exportTool(tool));
        button(controls,'Remove','remove',()=>{
          controls.replaceChildren();
          button(controls,'Cancel','cancel',filter);
          button(controls,'Confirm removal','confirm',()=>{removeTool(tool);browse();});
        });
      }
      if(!rows.childElementCount)el(rows,'p','No saved tools match this search.');
    }
    search.oninput=filter;filter();
    el(body,'p','Stored in this browser on this site. Export a tool to move it to another browser. Review calculation names, descriptions and constants before sharing.');
  }
  safe(source?save:browse)();
}
