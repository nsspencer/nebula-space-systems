// Package authoring is data-only. Drafts keep raw text, while shared definitions
// and local templates contain typed data and never include execution grants.
import {definitionOf} from './science-model.mjs';
import {scienceDigest} from './science-digest.mjs';

const pretty=value=>JSON.stringify(value,null,2);
const groups={modules:['module','Module'],examples:['example','Example'],tests:['test','Test'],
  references:['reference','Reference'],templates:['template','Dashboard']};
const jsonFields={examples:['parameters'],tests:['parameters','checks'],templates:['settings']};
const empty=(id,documentation='')=>({id,version:'1.0.0',documentation,modules:[],examples:[],tests:[],references:[],templates:[]});
const entryId=(id,items)=>{
  let i=1;
  while(items.some(item=>item.id===id+i))i++;
  return id+i;
};
function convert(model,asText){
  const copy=structuredClone(model);
  for(const [group,keys] of Object.entries(jsonFields)){
    for(const [i,item] of copy[group].entries())for(const key of keys){
      try{item[key]=asText?pretty(item[key]):JSON.parse(item[key])}
      catch(e){throw Error(groups[group][1]+' '+(i+1)+' '+key+' · '+e.message)}
    }
  }
  for(const entry of copy.references)if(!entry.sha256)delete entry.sha256;
  return copy;
}

export function packageExample(){
  const library=empty('calibration','Apply a dimensionless gain to the average of five synthetic angles. The reference mean is 14 degrees.');
  library.modules.push({id:'gain',source:'import numpy as np\n\ndef calibrated_mean(values, gain):\n    return float(np.nanmean(values)) * gain'});
  library.examples.push({id:'half',name:'Half gain',parameters:{gain:0.5}});
  library.tests.push({id:'unity',name:'Reference mean',parameters:{gain:1},
    checks:[{output:'average',column:'angle',expected:14,atol:1e-10}]});
  library.references.push({title:'Synthetic observations',citation:'Arithmetic mean of [11, 11, 14, 15, 19] degrees.'});
  library.templates.push({id:'mean',name:'Calibrated angle',output:'average',settings:{series:['angle'],stroke:'points',color:'#77ddec'}});
  return {id:'calibration',name:'Mean angle calibration',version:1,library,engine:'python',packages:['numpy'],
    inputs:[{id:'samples',columns:['angle']}],parameters:[{id:'gain',name:'Gain',type:'number',value:1,min:0,max:2}],
    outputs:[{id:'average',kind:'scalar',columns:[{id:'angle',type:'number',unit:'°'}]}],
    source:'from nebula_package.gain import calibrated_mean\n\ndef analyze(inputs, parameters):\n    angles = column(inputs["samples"], "angle")\n    return {"average": calibrated_mean(angles, parameters["gain"])}'};
}

export function portableTemplate(raw){
  const definition=definitionOf(raw);
  return {version:1,definition,digest:scienceDigest(definition)};
}
export function importTemplate(payload){
  if(!payload?.definition)return definitionOf(payload);
  const {definition,digest}=portableTemplate(payload.definition);
  if(payload.version!==1||digest!==payload.digest||Object.keys(payload).some(k=>!['version','definition','digest'].includes(k)))
    throw Error('The template digest or envelope changed. Review the original package before importing.');
  return definition;
}
export function downloadTemplate(raw){
  const pkg=portableTemplate(raw),lib=pkg.definition.library;
  const name=(lib?lib.id+'-'+lib.version:raw.id).replace(/[^a-zA-Z0-9_.-]/g,'_');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([pretty(pkg)],{type:'application/json'}));
  link.download=name+'.nebula.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),15000);
}

export function packageEditor(ui,{parent,definition,recovery,values,read,checks,outputs,edit}){
  const {ctx:{el},row,button,field,select,area,section,sessionCall,notice}=ui;
  const python=definition.engine==='python';
  let model=recovery?recovery.data:definition.library?convert(definition.library,true):null;
  const host=section(parent,'Reusable package',recovery?.open??!!model);
  const panel=el(host,'div','','sci-package');
  const moduleInputs=new Map();
  const draw=()=>{
    moduleInputs.clear();
    panel.replaceChildren();
    if(!model){
      el(panel,'p','Bundle a versioned definition with guidance, test cases, references and display settings. Review and lock its runtime before saving.','sci-note');
      button(panel,'Create package',()=>{
        model=empty(definition.id);draw();edit();
      });
      return;
    }
    function bind(parent,item,key,name,lines=0){
      if(lines)el(parent,'small',name);
      const input=lines?area(parent,name,item[key]??'',lines):field(parent,name,item[key]);
      input.oninput=()=>item[key]=input.value;
      return input;
    }
    const heading=row(panel);
    bind(heading,model,'id','Package ID');
    bind(heading,model,'version','Package version');
    bind(panel,model,'documentation','Documentation',4);
    const lock=model.lock;
    el(panel,'p',lock?'Locked · '+lock.id+' · '+lock.digest.slice(0,12):'No runtime lock. Choose Lock environment before saving.','sci-note');
    if(lock)el(section(panel,'Review runtime lock'),'pre',pretty(lock));
    const line=row(panel);
    button(line,lock?'Re-lock environment':'Lock environment',async()=>{
      const revision=ui.revision(),draft=read({unlock:true}),snapshot=pretty(draft);
      const {package:preview}=await sessionCall({mode:'package',definition:draft,revision});
      if(panel.isConnected===false||revision!==ui.revision()||snapshot!==pretty(read({unlock:true})))
        throw Error('Inputs changed while locking. Review the definition again.');
      const next=preview.definition.library.lock;
      if(lock&&!confirm('Replace the runtime lock with '+next.id+' · '+next.digest+'? Review the saved tests before relying on a new runtime.'))return;
      model.lock=next;draw();edit();notice('Environment locked. Save the definition to keep this package.');
    },'sci-primary');
    button(line,'Review package',async()=>{
      const revision=ui.revision(),draft=read();
      const {package:preview}=await sessionCall({mode:'package',definition:draft,revision});
      if(panel.isConnected===false||revision!==ui.revision()||pretty(draft)!==pretty(read()))
        throw Error('Review the changed definition again.');
      notice(preview.compatible?'Compatible package · '+preview.digest+'. Nothing ran.':preview.warning,!preview.compatible);
    });
    button(line,'Remove package',()=>{
      if(!confirm('Remove the package metadata and modules from this draft? Check imports in the main source before saving.'))return;
      model=null;draw();edit();
    });
    const defaults=()=>pretty(Object.fromEntries(values.map(p=>[p.id,p.value])));
    for(const [group,[noun,label]] of Object.entries(groups)){
      if(group==='modules'&&!python)continue;
      const list=model[group];
      const title=group==='templates'?'Dashboard templates':label+'s';
      const folder=section(panel,title+' · '+list.length,!!list.length);
      if(group==='modules')el(folder,'small','Put dependencies first. Import a function using from nebula_package.gain import calibrated_mean.');
      if(group==='tests')el(folder,'small','Checks use output, column and expected, with optional row, atol and rtol. Row numbers start at zero.');
      for(const [i,entry] of list.entries()){
        const card=el(folder,'div','','sci-factor'),top=row(card),name=label+' '+(i+1);
        if(group!=='references')bind(top,entry,'id',name+' ID');
        if(group==='modules'){
          const source=bind(card,entry,'source',name+' source',7);
          moduleInputs.set(entry,{source,folder});
          source.className='sci-code';
          const order=row(card);
          for(const [direction,offset] of [['up',-1],['down',1]])button(order,'Move '+noun+' '+direction,()=>{
            list.splice(i,1);list.splice(i+offset,0,entry);draw();edit();
          }).disabled=!list[i+offset];
        }else if(group==='references'){
          bind(top,entry,'title',name+' title');
          bind(card,entry,'citation',name+' citation',2);
          bind(row(card),entry,'sha256',name+' SHA-256').placeholder='Optional source digest';
        }else{
          bind(top,entry,'name',name+' name');
          if(group==='templates'){
            const options=outputs().map(p=>[p.id,p.id]);
            if(!options.some(([key])=>key===entry.output))options.unshift([entry.output,'Review · '+entry.output]);
            const output=select(top,name+' output',options,entry.output);
            output.onchange=()=>entry.output=output.value;
          }
          for(const key of jsonFields[group])bind(card,entry,key,name+' '+key,3);
          const tools=row(card);
          if(group==='templates')button(tools,'Use dashboard settings',()=>{
            const view=ui.ctx.project.science?.views.find(v=>v.id==='output/'+definition.id+'/'+entry.output);
            if(!view)throw Error('Save dashboard defaults for this output in Results first.');
            entry.settings=pretty(view.settings);draw();edit();
          });
          else button(tools,'Use current parameters',()=>{entry.parameters=defaults();draw();edit()});
          if(group==='tests')button(tools,'Use numerical checks',()=>{entry.checks=checks();draw();edit()});
        }
        button(row(card),'Remove '+noun,()=>{if(confirm('Remove '+name+'?')){list.splice(i,1);draw();edit()}});
      }
      button(folder,'Add '+noun,()=>{
        const id=entryId(noun,list),name=label+' '+(list.length+1);
        list.push(group==='modules'?{id,source:''}:group==='references'?{title:'',citation:''}:
          group==='templates'?{id,name,output:outputs()[0]?.id??'',settings:'{}'}:
          {id,name,parameters:defaults(),...(group==='tests'&&{checks:checks()})});
        draw();edit();
      });
    }
  };
  draw();
  return {
    focusModule(id,line){
      const location=moduleInputs.get(model?.modules.find(m=>m.id===id));
      if(!location)throw Error('This module is no longer in the draft.');
      const {folder,source}=location;
      host.open=folder.open=true;
      const lines=source.value.split('\n'),offset=lines.slice(0,line-1).join('\n').length+(line>1?1:0);
      source.focus();source.setSelectionRange(offset,offset+(lines[line-1]?.length??0));
      source.scrollIntoView({block:'nearest'});
    },
    draft:()=>({open:host.open,data:model}),
    read(unlock=false){
      if(!model)return;
      const library=convert(model,false);
      if(unlock)delete library.lock;
      else if(!library.lock)throw Error('Choose Lock environment under Reusable package before saving.');
      return library;
    }
  };
}

export function projectPackages(ui){
  const {ctx:{el,project},body,row,select,button,sessionCall,section,safe,notice}=ui;
  const saved=project.science?.definitions.filter(d=>d.library)??[];
  if(!saved.length)return;
  const header=el(body,'section','','sci-package');
  el(header,'h3','Scenario packages');
  el(header,'small','These actions use the saved release. Unsaved Definition drafts stay separate.');
  const pick=select(row(header),'Saved package',saved.map(d=>[d.id,d.name+' · '+d.library.id+' '+d.library.version]),
    saved.find(d=>d.id===(ui.packageId??ui.executionId))?.id??saved[0].id);
  const card=el(header,'div');
  let serial=0;
  pick.onchange=safe(async()=>{
    const ticket=++serial,revision=ui.revision(),id=ui.packageId=pick.value;
    const active=()=>ticket===serial&&card.isConnected!==false&&ui.revision()===revision;
    card.replaceChildren();
    const {package:info}=await sessionCall({mode:'package',id,revision});
    if(!active())return;
    const d=info.definition,lib=d.library;
    el(card,'p',lib.documentation);
    el(card,'p',info.compatible?'Compatible · '+lib.lock.id:info.warning,info.compatible?'sci-note':'sci-warn');
    const release=section(card,'Review release · '+info.digest.slice(0,12));
    el(release,'p','The digest identifies this definition. Review the source and references before running imported code.');
    el(release,'pre',pretty(d));
    const tools=row(card);
    button(tools,'Edit package',()=>ui.load(d));
    button(tools,'Export package',()=>downloadTemplate(d));
    function cases(list,isTest){
      if(!list.length)return;
      const name=isTest?'Test':'Example';
      const line=row(card);
      const item=select(line,name+' case',list.map(t=>[t.id,t.name+' · '+t.id]),list[0].id);
      button(line,'Run '+name.toLowerCase(),()=>ui.run({mode:'run',id,revision,[isTest?'testId':'exampleId']:item.value})).disabled=!info.compatible;
      const detail=section(card,'Review '+name.toLowerCase()+' inputs'+(isTest?' and checks':''));
      const code=el(detail,'pre');
      item.onchange=()=>code.textContent=pretty(list.find(t=>t.id===item.value));
      item.onchange();
    }
    cases(lib.examples,false);cases(lib.tests,true);
    if(lib.templates.length){
      const line=row(card);
      const template=select(line,'Dashboard template',lib.templates.map(t=>[t.id,t.name+' · '+t.output]),lib.templates[0].id);
      const data=el(section(card,'Review dashboard settings'),'pre');
      template.onchange=()=>data.textContent=pretty(lib.templates.find(t=>t.id===template.value));
      template.onchange();
      button(line,'Apply template',async()=>{
        const t=lib.templates.find(t=>t.id===template.value),key='output/'+id+'/'+t.output;
        if(ui.ctx.project.science.views.some(v=>v.id===key)&&!confirm('Replace the saved dashboard settings for '+t.output+'?'))return;
        await sessionCall({mode:'style',id:key,settings:t.settings,commit:true,revision},'of_custom',true);
        if(card.isConnected!==false)await pick.onchange();
        notice('Dashboard defaults saved. Open Dashboard in Results to see the style.');
      });
    }
    const history=section(card,'Validation history · '+info.history.length,!!info.history.length);
    if(!info.history.length)el(history,'small','Run and retain a package test to begin collecting evidence.');
    for(const r of [...info.history].reverse()){
      const line=row(history);
      el(line,'span',[r.version,r.current?'Same definition':'Earlier definition',new Date(r.created).toISOString().slice(0,19)+' UTC',
        r.tests.length?r.tests.join(', '):'No named tests',r.validation.replaceAll('-',' '),r.digest.slice(0,10)].join(' · '),'sci-source');
      button(line,'View result',()=>ui.viewRun(r.runId));
      button(line,'Replay run',()=>ui.run({runId:r.runId,revision}));
    }
  });
  pick.onchange();
}

export function importPanel(ui){
  const {ctx:{el},section,area,body,button,notice,safe,sessionCall}=ui;
  const host=section(body,'Import a definition');
  el(host,'p','Select a JSON file or paste a definition. The digest checks the file contents. Review the author and code separately. Import never runs it.');
  const file=el(host,'input');file.type='file';file.accept='.json,application/json';
  file.setAttribute('aria-label','Template file');
  const json=area(host,'Template JSON',ui.importText??'');
  json.oninput=()=>ui.importText=json.value;
  file.onchange=safe(async()=>{
    const source=file.files[0];
    if(!source)return;
    const {limits}=await sessionCall({mode:'environment'});
    if(source.size*8>limits.bufferBytes)throw Error('Template parsing exceeds the current browser buffer budget. Review the file size and memory settings.');
    const value=await source.text();
    if(file.isConnected===false||file.files[0]!==source)return;
    if(json.value.trim()&&!confirm('Replace the template text in this panel?'))return;
    ui.importText=json.value=value;
    notice('Template loaded. Choose Review definition to inspect the source.');
  });
  button(host,'Review definition',()=>{
    const definition=importTemplate(JSON.parse(json.value));
    ui.load(definition,true);
  });
}
