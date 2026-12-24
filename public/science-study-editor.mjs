// The JSON study remains authoritative. Guided edits update the same draft
// used by Save, Estimate and Run. Keep unfinished input text browser-local.
import {adaptiveModes,studyModes} from './science-study-schema.mjs';
import {solverSchema} from './science-solver-schema.mjs';

const methods={
  grid:['Grid','Every combination, including each endpoint. Integer steps must divide the range evenly.'],
  monteCarlo:['Monte Carlo','Sample each range or list uniformly with a repeatable seed.'],
  latin:['Latin hypercube','Stratify each variable to explore the design space with fewer evaluations.'],
  sobol:['Sobol sequence','Use a power of two for the sample count.'],
  centralComposite:['Central composite','Set the number of center replicates. The design adds factorial and axial cases.'],
  sensitivity:['Sobol sensitivity','Use a power of two for the base sample count. The full design needs additional cases per variable.'],
  gradient:['Gradient search','Search using finite differences. Start from the parameter defaults.'],
  pattern:['Pattern search','Explore nearby points without derivatives. Start from the parameter defaults.'],
  differentialEvolution:['Differential evolution','Search a population of candidates. Allow enough evaluations for at least one population.']
};
const adaptive=method=>adaptiveModes.includes(method);
const ranges=p=>p&&!p.options&&['number','integer'].includes(p.type??'number');
const choices=p=>p?.options??(p?.type==='boolean'?[true,false]:undefined);
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
const pretty=v=>JSON.stringify(v,null,2);
const unit=c=>c?.unit?' · '+c.unit:'';
const fitting=['rmse','mae','maxError'];
const solverLabels={xtol:'Range tolerance',ftol:'Objective tolerance',stallGenerations:'Stall limit',
  initialStep:'Initial radius',reduction:'Contraction',difference:'Difference step',
  population:'Population',mutation:'Mutation',crossover:'Crossover'};
function settings(mode){
  return adaptive(mode)?['xtol','ftol','stallGenerations',...(mode==='differentialEvolution'?
    ['population','mutation','crossover']:mode==='gradient'?['initialStep','reduction','difference']:['initialStep','reduction'])]:[];
}
function numericColumns(outputs){
  if(!Array.isArray(outputs))return [];
  return outputs.flatMap(o=>Array.isArray(o?.columns)?o.columns.filter(c=>c?.id&&['number','scalar'].includes(c.type??'number'))
    .map(c=>({output:o.id,column:c.id,unit:c.unit,single:o.kind==='scalar'})):[]);
}
function initialVariable(p,grid){
  if(!ranges(p))return {id:p.id,values:choices(p)?.slice()??[p.value]};
  const min=p.min??Math.min(p.value??0,(p.max??1)-1);
  const max=p.max??Math.max(p.value??1,min+1);
  return {id:p.id,min,max,...(grid&&{steps:2})};
}
function initialMetric(columns){
  const c=columns.find(c=>c.single)??columns[0];
  return c?{output:c.output,column:c.column,...(!c.single&&{statistic:'mean'})}:{expression:0,unit:'1'};
}
export function initialStudy(parameters,outputs){
  return {mode:'grid',variables:parameters.length?[initialVariable(parameters[0],true)]:[],
    objective:{...initialMetric(numericColumns(outputs)),direction:'min'},constraints:[]};
}
function number(s){
  if(!s.trim()||!Number.isFinite(Number(s)))throw Error('Enter a finite number.');
  return Number(s);
}
// Keep holes distinct from explicit zeros. A skipped reference would move
// every subsequent weight to the wrong observation.
const numbers=s=>s.split(',').flatMap(part=>part.trim().split(/\s+/).map(number));

// Render from an existing plan when possible. Never replace malformed source
// with a suggested plan just because the analyst opened the controls.
export function studyEditor({el,row,button,field,select,area,section,edit,host,parameters,outputs,spec,recovery}){
  const tools=row(host),panel=el(host,'div','','sci-design');
  let plan,columns,restore,controls=[],summary;
  const buffer=new WeakMap();
  function save(){
    if(!plan)return;
    return Object.fromEntries(controls.filter(c=>buffer.get(c.item)?.has(c.key)).map(c=>[c.label,c.input.value]));
  }
  function check(){
    const bad=controls.find(c=>c.error);
    if(!bad)return;
    for(let parent=bad.input.parentElement;parent&&parent!==host;parent=parent.parentElement)
      if(parent.tagName==='DETAILS')parent.open=true;
    bad.input.focus();throw Error(bad.label+' · '+bad.error);
  }
  function update(redraw=false){
    spec.value=pretty(plan);
    if(redraw)draw();
    else countCases();
    edit();
  }
  function countCases(){
    if(!summary)return;
    const n=plan.mode==='grid'?plan.variables.reduce((v,x)=>v*(x.values?.length??x.steps),1):
      (plan.count??(plan.mode==='centralComposite'?1:undefined));
    summary.textContent=!plan.variables.length?'Choose at least one variable.':
      !Number.isSafeInteger(n)||n<1?'Review the count and variable bounds.':
      n.toLocaleString()+' '+(adaptive(plan.mode)?'maximum evaluations':plan.mode==='sensitivity'?'base samples':
        plan.mode==='centralComposite'?'center replicates':n===1?'case':'cases')+' · '+plan.variables.length+
        (plan.variables.length===1?' variable':' variables');
  }
  function itemField(parent,item,key,label,{format=String,parse=number,placeholder='',lines,required=false}={}){
    const text=restore&&Object.hasOwn(restore,label)?restore[label]:buffer.get(item)?.get(key);
    const raw=text??(item[key]==null?'':format(item[key]));
    if(lines)el(parent,'small',label);
    const input=lines?area(parent,label,raw,lines):field(parent,label,raw);
    if(parse===number)input.inputMode='decimal';
    input.placeholder=placeholder;
    const control={label,item,key,input};
    controls.push(control);
    const read=()=>{
      if(!buffer.has(item))buffer.set(item,new Map());
      buffer.get(item).set(key,input.value);
      try{
        if(input.value.trim()===''&&!required)delete item[key];
        else item[key]=parse(input.value);
        control.error='';
      }catch(e){control.error=e.message}
      input.setAttribute('aria-invalid',String(!!control.error));
    };
    if(text!==undefined)read();
    input.oninput=()=>{read();update()};
    return input;
  }
  function choice(parent,label,options,value,change){
    const v=String(value??'');
    if(!options.some(([key])=>key===v))options.unshift([v,v?'Unavailable · '+v:'Choose…']);
    const control=select(parent,label,options,v);
    control.onchange=()=>{change(control.value);update(true)};
    return control;
  }
  function drop(item,...keys){
    for(const key of keys){delete item[key];buffer.get(item)?.delete(key)}
  }
  function setMethod(mode){
    const before=plan.mode;
    if(before===mode)return;
    if(mode==='grid')drop(plan,'count');
    else if(before==='grid'||!plan.count)plan.count=mode==='centralComposite'?1:adaptive(mode)?128:16;
    for(const axis of plan.variables){
      if(mode==='grid'&&!axis.values)axis.steps=2;
      else drop(axis,'steps');
    }
    if(plan.solver){
      const stay=settings(mode);
      drop(plan.solver,...Object.keys(solverLabels).filter(k=>!stay.includes(k)));
      if(!adaptive(mode))delete plan.solver;
    }
    plan.mode=mode;
  }
  function renderVariables(grid,isSolver){
    const list=plan.variables;
    const available=parameters.filter(p=>!list.some(v=>v.id===p.id));
    el(panel,'h4','Variables');
    if(!parameters.length)el(panel,'p','Add a parameter in Parameters, then build its controls.','sci-warn');
    for(const [i,item] of list.entries()){
      const p=parameters.find(x=>x.id===item.id),allowed=[...(p?[p]:[]),...available];
      const card=el(panel,'div','','sci-factor'),line=row(card),name='Variable '+(i+1);
      choice(line,name,allowed.map(v=>[v.id,(v.name??v.id)+unit(v)+' · '+(v.type??'number')]),item.id,
        id=>{list[i]=initialVariable(parameters.find(v=>v.id===id),grid);if(grid)drop(plan,'count')});
      if(ranges(p)&&(!isSolver||item.values))choice(line,name+' kind',[['range','Range'],['choices','List']],
        item.values?'choices':'range',key=>{
          list[i]=key==='range'?initialVariable(p,grid):{id:p.id,values:[p.value]};
          if(grid)drop(plan,'count');
        });
      button(line,'Remove variable',()=>{list.splice(i,1);if(grid)drop(plan,'count');update(true)});
      if(!p){
        el(card,'p','Select a declared parameter or remove this variable.','sci-warn');continue;
      }
      if(isSolver&&(!ranges(p)||p.type==='integer'||item.values))
        el(card,'p','This solver needs a continuous numeric range without discrete choices.','sci-warn');
      if(item.values){
        const offered=choices(p);
        if(offered){
          const values=el(card,'div','','sci-choices');
          for(const value of offered){
            const label=el(values,'label'),box=el(label,'input');
            box.type='checkbox';box.checked=item.values.includes(value);
            box.setAttribute('aria-label',name+' · '+String(value));
            el(label,'span',String(value));
            box.onchange=()=>{
              item.values=box.checked?[...item.values,value]:item.values.filter(x=>x!==value);
              if(grid)drop(plan,'count');update();
            };
          }
        }else{
          const strings=p.type==='string';
          itemField(card,item,'values',name+' choices',{
            format:v=>v.join(strings?'\n':', '),lines:2,required:true,
            parse:s=>{if(grid)drop(plan,'count');return strings?s.split('\n'):numbers(s)},
            placeholder:strings?'One value per line':'Values separated by commas'
          });
        }
      }else{
        const range=row(card);
        itemField(range,item,'min',name+' minimum',{required:true});
        itemField(range,item,'max',name+' maximum',{required:true});
        if(grid)itemField(range,item,'steps',name+' steps',{required:true,parse:s=>{drop(plan,'count');return number(s)}});
      }
    }
    button(row(panel),'Add variable',()=>{
      list.push(initialVariable(available[0],grid));
      if(grid)drop(plan,'count');update(true);
    }).disabled=!available.length;
  }
  function renderMetric(rule,name,constraint,remove){
    const card=el(panel,'div','','sci-factor');
    const title=row(card);
    el(title,'strong',name,'sci-source');
    if(remove)button(title,'Remove '+name.toLowerCase(),()=>{remove();update(true)});
    const expression=Object.hasOwn(rule,'expression');
    const key=({output,column})=>output+'.'+column;
    const choices=columns.map(c=>[key(c),key(c)+unit(c)]);
    choices.push(['expression','Workflow expression']);
    const line=row(card);
    choice(line,name+' source',choices,expression?'expression':key(rule),selected=>{
      drop(rule,'output','column','expression','unit','statistic','reference','weights','missing');
      if(selected==='expression'){
        const c=columns.find(c=>c.single);
        rule.expression=c?{$ref:'outputs.'+key(c)}:0;rule.unit=c?.unit??'1';
      }else{
        const c=columns.find(v=>key(v)===selected);
        rule.output=c.output;rule.column=c.column;
        if(!c.single)rule.statistic='mean';
      }
    });
    if(!constraint)choice(line,name+' direction',[['min','Minimize'],['max','Maximize']],rule.direction,v=>rule.direction=v);
    if(expression){
      itemField(line,rule,'unit',name+' unit',{parse:s=>s.trim(),required:true});
      itemField(card,rule,'expression',name+' expression',{format:pretty,parse:JSON.parse,lines:4,required:true});
      const examples=section(card,'Expression examples and references');
      const sample=columns.find(c=>c.single)??columns[0];
      const ref=sample?(sample.single?'outputs.':'series.')+key(sample):'parameters.'+(parameters[0]?.id??'x');
      const example={$op:sample&&!sample.single?'mean':'abs',args:[{$ref:ref}]};
      el(examples,'small','Example · '+(example.$op==='mean'?'series mean':'absolute value'));
      el(examples,'pre',pretty(example));
      if(sample||parameters.length)button(examples,'Use '+name.toLowerCase()+' example',()=>{
        if(!confirm('Replace this expression and its unit with the example?'))return;
        drop(rule,'expression','unit');
        rule.expression=example;rule.unit=sample?.unit||parameters[0]?.unit||'1';update(true);
      });
      for(const p of parameters)el(examples,'div',JSON.stringify({$ref:'parameters.'+p.id})+unit(p));
      for(const c of columns){
        el(examples,'div',JSON.stringify({$ref:(c.single?'outputs.':'series.')+key(c)})+unit(c));
        el(examples,'div',JSON.stringify({$ref:'quality.'+key(c)})+' · quality flags');
      }
      el(examples,'small','Use workflow v2 syntax. Return one number in the stated unit. To call score from Reusable functions, use');
      el(examples,'pre',pretty({$call:'score',args:[example]}));
    }else{
      const modes=[['','Single row'],['mean','Mean'],['min','Minimum'],['max','Maximum'],['sum','Sum'],['rms','RMS'],
        ['last','Last sample'],['rmse','RMSE vs reference'],['mae','Mean absolute error'],['maxError','Maximum error']];
      choice(line,name+' statistic',modes,rule.statistic??'',value=>{
        if(value)rule.statistic=value;else drop(rule,'statistic','missing');
        if(!fitting.includes(value))drop(rule,'reference','weights');
        else if(value==='maxError')drop(rule,'weights');
      });
      if(rule.statistic)choice(line,name+' missing data',[['fail','Fail'],['skip','Skip missing']],rule.missing??'fail',
        value=>rule.missing=value);
      if(fitting.includes(rule.statistic)){
        const list={format:v=>v.join(', '),parse:numbers,lines:2};
        itemField(card,rule,'reference',name+' reference',{...list,placeholder:'Reference samples in output units',required:true});
        if(rule.statistic!=='maxError')itemField(card,rule,'weights',name+' weights',{...list,placeholder:'Optional nonnegative weights'});
        el(card,'small','Enter one value per sample in row order. Use spaces or commas as separators.');
        if(rule.statistic!=='maxError')el(card,'p','Example · observations 11, 11, 14, 15, 19 with weights 1, 0, 1, 1, 2 ignore the second sample and double the last.','sci-note');
      }
    }
    if(constraint){
      const bounds=row(card);
      itemField(bounds,rule,'min',name+' lower bound',{placeholder:'No lower bound'});
      itemField(bounds,rule,'max',name+' upper bound',{placeholder:'No upper bound'});
    }
  }
  function draw(){
    panel.replaceChildren();controls=[];
    const grid=plan.mode==='grid',isSolver=adaptive(plan.mode);
    const mode=row(panel);
    choice(mode,'Study method',Object.entries(methods).map(([id,[title]])=>[id,title]),plan.mode,setMethod);
    if(!grid){
      const title=isSolver?'Evaluation budget':plan.mode==='sensitivity'?'Base samples':
        plan.mode==='centralComposite'?'Center replicates':'Sample count';
      itemField(mode,plan,'count',title,{required:true});
    }
    itemField(mode,plan,'seed','Study seed',{placeholder:'Analysis seed'});
    choice(mode,'Statistics',[['no','Summary'],['yes','Include diagnostics']],plan.diagnostics?'yes':'no',
      value=>plan.diagnostics=value==='yes');
    summary=el(panel,'strong','','sci-study-count');countCases();
    el(panel,'p',methods[plan.mode][1],'sci-note');
    if(isSolver){
      el(panel,'small','Each evaluation depends on earlier results. Leave Cases per vector batch blank.');
      const solver=section(panel,'Solver settings',!!plan.solver);
      const line=row(solver);
      for(const key of settings(plan.mode)){
        const meta=solverSchema.properties[key];
        const field=itemField(line,plan.solver??={},key,solverLabels[key],{
          placeholder:String(meta.default??Math.max(8,8*plan.variables.length))
        });
        field.title=meta.description;
      }
      el(solver,'small','Leave blank for the displayed defaults. Range tolerances and search steps are fractions of each range.');
      button(solver,'Reset solver settings',()=>{delete plan.solver;update(true)});
    }
    renderVariables(grid,isSolver);
    el(panel,'h4','Objectives');
    el(panel,'p','The primary objective ranks feasible cases. Extra objectives mark the Pareto front.','sci-note');
    renderMetric(plan.objective,'Primary',false);
    for(const [i,rule] of (plan.additionalObjectives??[]).entries())
      renderMetric(rule,'Objective '+(i+2),false,()=>plan.additionalObjectives.splice(i,1));
    button(row(panel),'Add objective',()=>{
      (plan.additionalObjectives??=[]).push({...initialMetric(columns),direction:'min'});update(true);
    });
    el(panel,'h4','Constraints');
    el(panel,'p','Supply at least one bound per constraint. All bounds are inclusive.','sci-note');
    for(const [i,rule] of (plan.constraints??[]).entries())
      renderMetric(rule,'Constraint '+(i+1),true,()=>plan.constraints.splice(i,1));
    button(row(panel),'Add constraint',()=>{(plan.constraints??=[]).push(initialMetric(columns));update(true)});
    const f=section(panel,'Reusable functions',!!plan.functions||restore?.['Study functions']!==undefined);
    el(f,'small','Define functions by name, with parameters and a formula or a workflow expression.');
    itemField(f,plan,'functions','Study functions',{format:pretty,parse:JSON.parse,lines:4,
      placeholder:'{"score":{"params":["x"],"formula":"x*x"}}'});
  }
  function close(){
    plan=summary=undefined;
    controls=[];panel.replaceChildren();
    spec.hidden=false;
    show.hidden=false;hide.hidden=true;
  }
  function open(saved){
    const schema=outputs(),blank=!spec.value.trim();
    columns=numericColumns(schema);
    const candidate=blank?initialStudy(parameters,schema):JSON.parse(spec.value);
    const rules=[candidate?.objective,...[candidate?.constraints,candidate?.additionalObjectives].flatMap(items=>items??[])];
    if(!studyModes.includes(candidate?.mode)||!Array.isArray(candidate.variables)||
      !candidate.variables.every(v=>plain(v)&&(!Object.hasOwn(v,'values')||Array.isArray(v.values)))||
      !rules.every(r=>plain(r)&&['weights','reference'].every(k=>!Object.hasOwn(r,k)||Array.isArray(r[k])))||
      [candidate.constraints,candidate.additionalObjectives].some(list=>list!==undefined&&!Array.isArray(list))||
      (candidate.solver!==undefined&&!plain(candidate.solver)))
      throw Error('Review the study JSON. Provide a supported method, a variable list and an objective.');
    plan=candidate;restore=saved;
    show.hidden=true;hide.hidden=false;spec.hidden=true;
    draw();restore=undefined;
    if(blank)update();
  }
  const show=button(tools,'Design study',()=>open(),'sci-primary');
  const hide=button(tools,'Edit study JSON',()=>{check();close()});
  hide.hidden=true;
  if(recovery){
    try{open(recovery)}catch{close()} // malformed draft text stays available for repair
  }
  return {save,check,close};
}
