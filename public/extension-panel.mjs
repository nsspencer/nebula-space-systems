import {registry} from './studio-registry.mjs';
import {commandFor} from './extension-schema.mjs';
import {prepareExtension} from './extension-client.mjs';
import {extensionContract} from './extension-contract.mjs';

const stamp=t=>new Date(t).toISOString();
export function extensionPanel({host,el,btn,input,select,p,g,selected,compute,write,installStudy}){
  const note=el(host,'p','Generate editable JSON. Review inputs before running the script. Object commands can contain private locations and measurements.','sd-source');
  const policy=select(host,'Object command','actionExtension',{insert:'Insert into a new project',replace:'Replace matching IDs'});
  const index=registry(p,g);
  const list=Object.fromEntries([...index.items.values()].filter(n=>!['body','scenario','view'].includes(n.type))
    .map(n=>[n.id,n.name+' · '+n.id]));
  const item=select(host,'Use a GUI object','commandObject',list,selected,true);
  if(Object.keys(list).length){
    const clock=select(host,'Replay timing','commandClock',{source:'Source settings',destination:'Destination settings'});
    const help=el(host,'p','','sd-source');
    clock.onchange=()=>help.textContent=clock.value==='source'?
      'An empty scenario adopts the source clock, mask and cadence. Existing settings must match.':
      'Keep the destination clock, mask and cadence. Calculated results can change.';
    clock.onchange();
    const actions=el(host,'div','','st-actions');
    note.setAttribute('role','status');
    const one=btn(actions,'Generate object command',()=>{
      try{
        const command=commandFor(index.items.get(item.value),policy.value);
        write(command,'Generated one command. Referenced IDs must exist when you run it.');
      }catch(e){note.textContent=e.message+' Use Include inputs to copy the complete definition.'}
    });
    const bundle=btn(actions,'Include inputs',async()=>{
      const id=item.value;
      one.disabled=bundle.disabled=item.disabled=clock.disabled=true;
      note.textContent='Checking inputs and replay settings…';
      try{
        const command={action:'recipe',id,clock:clock.value};
        const {responses:[{document,summary}]}=await compute({mode:'actions',document:{version:1,commands:[command]}},p);
        if(!host.isConnected)return;
        write(document,'Included '+summary.spacecraft+' spacecraft, '+summary.locations+' locations, '+
          summary.components+' components and '+summary.publications+' frozen runs. Review private data before sharing.');
        note.textContent='Ready. Choose another object to generate a new script.';
      }catch(e){note.textContent=e.message}
      finally{one.disabled=bundle.disabled=item.disabled=clock.disabled=false}
    });
    el(host,'p','Include inputs builds a standalone script. Matching IDs must agree. The replace option applies only to single commands and provider packages.','sd-source');
  }else item.parentElement.hidden=true;
  el(host,'h3','Provider package');
  el(host,'p','Check a local provider file or paste JSON. Version 2 adds reusable models, constraints, study objectives and report styles. Checking runs locally and leaves the project unchanged.','sd-source');
  const file=input(host,'Select extension file','providerPackage','','file',{accept:'.json',required:false});
  file.style.maxWidth='100%';
  const edit=el(host,'details');
  el(edit,'summary','Write a package or try an example');
  const text=el(edit,'textarea');text.name='extensionSource';text.spellcheck=false;
  text.setAttribute('aria-label','Extension JSON');text.style.cssText='width:100%;min-height:12em';
  btn(edit,'Load power model example',()=>{
    const {example}=extensionContract();
    const shift=p.start-example.from;
    for(const row of example.providers[0].samples)row[0]+=shift;
    example.from+=shift;example.until+=shift;
    text.value=JSON.stringify(example,null,2);file.value='';bindings={};reset();
    previewTime.value=stamp(example.from+300000).slice(0,-1);
    status.textContent='Two regulators and a load profile over ten minutes from the scenario start. Edit the JSON, then check the package.';
  });
  const policyFields=el(host,'div','','sd-pair');
  const budget=input(policyFields,'Memory · MiB','extensionMemory',64,'number',{min:.001});
  const time=input(policyFields,'Timeout · s','extensionTime',10,'number',{min:.001});
  const previewTime=input(host,'Preview UTC','extensionInstant',stamp(p.time).slice(0,-1),'datetime-local',{step:'.001'});
  const mapping=el(host,'div'),actions=el(host,'div','','st-actions');
  const status=el(host,'p','','sd-source');status.setAttribute('role','status');
  const preview=el(host,'pre');preview.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto';
  const study=el(host,'div');
  let controller,current,bindings={};
  const review=btn(actions,'Check package',async()=>{
    if(!file.files.length&&!text.value.trim()){status.textContent='Select an extension file or paste JSON first.';status.scrollIntoView({block:'nearest'});return}
    const local=controller=new AbortController();
    study.replaceChildren();current=null;
    status.textContent='Checking…';preview.textContent='';review.disabled=true;apply.disabled=true;stop.hidden=false;
    try{
      const result=await prepareExtension(file.files[0]??text.value,{scenarioStart:p.start,previewTime:Date.parse(previewTime.value+'Z'),
        bindings,signal:local.signal,budgetMiB:budget.valueAsNumber,timeSeconds:time.valueAsNumber,action:policy.value,
        progress:n=>status.textContent='Checking providers · '+Math.round(n*100)+'%'});
      if(local!==controller||!host.isConnected)return;
      mapping.replaceChildren();
      let missing=false;
      if(result.unbound.length){
        const ports=Object.fromEntries([...g.objects.values()].filter(n=>n.type==='scalar').map(n=>[n.id,n.name+' · '+n.id+' · '+g.unit(n.id)]));
        for(const port of result.unbound){
          const field=select(mapping,port.id+' · '+port.unit,'extensionBinding',{'':'Choose a scalar',...ports},port.target,true);
          if(!field.value)missing=true;
          field.onchange=()=>{bindings[port.id]=field.value;reset();status.textContent='Recheck after binding the scalar inputs.'};
        }
      }
      current=result;apply.disabled=missing;
      status.textContent=result.source+' · '+result.revision+' · '+result.preview.length+' fields · estimated '+
        (result.estimatedBytes/1048576).toFixed(2)+' MiB'+(missing?' · Assign scenario inputs and recheck.':'');
      preview.textContent=stamp(result.time)+'\n'+result.preview.map(r=>r.id+' · '+r.type+' · '+(r.value??'—')+' '+r.unit).join('\n')+
        (result.unbound.length?'\nLive inputs evaluate on the scenario when you run the script.':'')+'\nSHA-256 · '+result.sha256;
      if(result.reports?.length)preview.textContent+='\nReports · '+result.reports.join(', ');
      if(result.objectives?.length){
        const metrics=result.objectives;
        el(study,'h3','Study objectives');
        for(const m of metrics)el(study,'p',(m.direction==='min'?'Minimize ':'Maximize ')+m.node+' · '+m.stat+
          (m.relation?' · '+(m.relation==='gte'?'≥ ':'≤ ')+m.threshold:''),'sd-source');
        const parameters=result.preview.filter(row=>row.type==='parameter');
        if(!missing&&installStudy&&parameters.length){
          const parameter=select(study,'Vary parameter','extensionParameter',
            Object.fromEntries(parameters.map(r=>[r.id,r.name+' · '+r.unit])),parameters[0].id);
          const levels=input(study,'Trial values, comma separated','extensionLevels',parameters[0].value);
          parameter.onchange=()=>{levels.value=parameters.find(r=>r.id===parameter.value).value};
          el(study,'p','Install these fields in the scenario and open the editable study. Review the grid before starting the run.','sd-source');
          const open=btn(study,'Install and review study',async()=>{
            const values=levels.value.split(',').map(s=>s.trim()?Number(s):NaN);
            if(!values.every(Number.isFinite)||new Set(values).size!==values.length){
              status.textContent='Enter distinct numeric trial values.';levels.focus();return;
            }
            open.disabled=true;
            try{await installStudy(result.document,{method:'grid',dimensions:[{node:parameter.value,key:'value',values}],metrics});}
            catch(e){status.textContent=e.message;open.disabled=false;}
          });
        }
      }
    }catch(e){if(local===controller)status.textContent=e.message}
    finally{if(local===controller){
      review.disabled=false;stop.hidden=true;controller=null;
      (preview.textContent?preview:status).scrollIntoView({block:'nearest'});
    }}
  });
  const stop=btn(actions,'Cancel package check',()=>controller?.abort());stop.hidden=true;
  const apply=btn(actions,'Use editable commands',()=>{
    if(!current)return;
    write(current.document);status.textContent='Commands ready in Recipe. Review IDs and run the script to register the providers.';
  });
  apply.disabled=true;
  function reset(){
    controller?.abort();controller=null;current=null;status.textContent='';preview.textContent='';study.replaceChildren();
    apply.disabled=true;review.disabled=false;stop.hidden=true;
  }
  file.onchange=()=>{bindings={};text.value='';mapping.replaceChildren();reset()};
  text.oninput=()=>{bindings={};file.value='';mapping.replaceChildren();reset()};
  policy.onchange=budget.oninput=time.oninput=previewTime.oninput=reset;
  host.addEventListener('toggle',()=>{if(!host.open)controller?.abort()});
}
