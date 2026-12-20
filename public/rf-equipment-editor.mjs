import {newId} from './scenario-contract.mjs';
import {hardware,hardwareNode,shareEquipment,selectedRefs,sourceKeys} from './rf-equipment.mjs';
import {rfPaths} from './rf-paths.mjs';
import {radioMenus,radioFields,normalizeLink} from './studio-link-budget.mjs';
import {mountEnvironment} from './rf-environment-editor.mjs';
import {mountElectronics} from './rf-electronics-editor.mjs';
import {rfExport,propertyRows,radioSource,radioRun} from './rf-export.mjs';

const options=list=>Object.fromEntries(list.map(n=>[n.id,n.name]));
const makeId=()=>'equipment-'+newId().slice(0,14);
const types=Object.fromEntries(Object.entries(hardware).map(([id,part])=>[id,part.label]));
const date=t=>t==null?'':new Date(t).toISOString().slice(0,23);
const available=t=>{
  if(!t)return null;
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?Z?$/.test(t))throw Error('Use an ISO UTC date and time.');
  const ms=Date.parse(t.endsWith('Z')?t:t+'Z');
  if(!Number.isFinite(ms)||date(ms).slice(0,10)!==t.slice(0,10))throw Error('Check the UTC date and time.');
  return ms;
};
const table=(text,dates)=>text.split(/\n/).filter(s=>s.trim()).map(row=>row.split(',').map((s,i)=>
  !s.trim()?NaN:dates&&i===0?available(s.trim()):Number(s)));

export function openEquipment(ctx,id){
  const {el,btn,select,input,windowFor,graph:g,project}=ctx;
  const nodes=[...g.objects.values()],parts=nodes.filter(n=>n.hardware),sites=nodes.filter(n=>n.record||n.point);
  const current=g.objects.get(id??ctx.selected),paths=rfPaths(project);
  const availablePaths=paths.filter(p=>!Object.keys(selectedRefs(p.profile)).length);
  const w=windowFor('rf-equipment','RF equipment','wide');
  const tabs=el(w.body,'div','','eq-tabs'),host=el(w.body,'div','','eq-main');
  const bar=el(w.shell,'div','','sd-actions eq-footer');
  function note(message){w.notice.textContent=message;}
  function checkbox(parent,name,caption,value){
    const label=el(parent,'label','','eq-tick');
    const n=el(label,'input');n.type='checkbox';n.name=name;n.checked=value;
    el(label,'span',caption);return n;
  }
  function apply(label,prepare){
    // Reuse the same generated object IDs when previewing and committing a draft.
    const keys=[];
    function proposal(){
      if(g!==ctx.graph)throw Error('The scenario changed. Reopen RF equipment to use its latest values.');
      let i=0;
      const p=ctx.snapshot();
      p.lab=structuredClone(g.lab);
      const selected=prepare(p,()=>keys[i++]??=makeId());
      return {p,selected};
    }
    bar.replaceChildren();btn(bar,'Cancel',w.close);
    btn(bar,'Show script',()=>ctx.reviewEdit(proposal().p,label));
    const button=btn(bar,label,async()=>{
      try{
        const {p,selected}=proposal();
        button.disabled=true;
        await ctx.change(p,selected,label);
        w.close();
      }catch(error){button.disabled=false;note(error.message);}
    },'primary');
    button.id='eq-apply';
  }
  function open(key,item){
    w.propertyId=undefined;
    host.replaceChildren();bar.replaceChildren();note('');
    for(const control of tabs.children)control.setAttribute('aria-pressed',String(control.dataset.tab===key));
    if(key==='connect')connect();
    else if(key==='new')edit();
    else{
      const picker=select(host,'Equipment object','equipment',options(parts),item?.id);
      const area=el(host,'div');
      picker.onchange=()=>{area.replaceChildren();edit(g.objects.get(picker.value),area);};
      picker.onchange();
    }
  }
  function connect(){
    el(host,'p','Share a receiver across existing paths. Each link keeps its own tuned channel, signal and transmitter. The link IDs and existing reports stay in place.');
    if(!availablePaths.length){
      el(host,'p',paths.length?'All paths use linked equipment. Use the Properties tab or detach assignments in a link before regrouping.':'Insert an RF link between two objects to start from a saved configuration.');
      btn(host,'New RF link…',()=>{w.close();ctx.command('rfLink');},'primary');
      return;
    }
    const top=el(host,'div','','sd-pair');
    const receivers=sites.filter(s=>availablePaths.some(p=>p.to===s.id));
    const selectedPath=availablePaths.find(p=>p.owner===current?.id||p.id===current?.id);
    const target=select(top,'Receiving platform','platform',options(receivers),selectedPath?.to??current?.id);
    const name=input(top,'System name','system','Survey','text');
    name.type='text';name.maxLength=48;
    const chooser=el(host,'div');
    const radios=el(host,'div');
    const shared=checkbox(host,'sharedEnvironment','Include the selected signals as mutual interference in one RF environment',true);
    const summary=el(host,'div','','eq-summary');
    let read;
    function update(){
      chooser.replaceChildren();radios.replaceChildren();
      const choices=availablePaths.filter(p=>p.to===target.value);
      const primary=select(chooser,'Use receiver settings from','reference',options(choices),selectedPath?.id);
      el(radios,'h3','Affected links');
      const checks=choices.map(path=>{
        const box=checkbox(radios,'use-'+path.id,path.name,true);
        el(box.parentElement,'small',path.profile.frequencyMHz+' MHz');
        return box;
      });
      read=()=>{
        const first=choices.find(p=>p.id===primary.value);
        return [first,...choices.filter((p,i)=>p!==first&&checks[i].checked)];
      };
      function preview(){
        const selected=read(),base=selected[0].profile;
        checks.forEach((box,i)=>{box.disabled=choices[i]===selected[0];if(box.disabled)box.checked=true;});
        summary.replaceChildren();
        el(summary,'h3',selected.length+' paths · '+selected.length+' channels · 1 receiver');
        const gain=base.gainDb+' dB gain · '+base.rxLossDb+' dB feeder loss · '+base.sensitivityDbw+' dBW minimum input';
        el(summary,'p',gain);
        const affected=[...hardware.rfReceiver.fields,...hardware.rfFrontEnd.fields,...hardware.rfFrontEnd.menus,'rxPattern','rxAntenna','rxAntennaId',
          ...(shared.checked?[...hardware.rfEnvironment.fields,'atmosphere','environment','rfEnvironment']:[])];
        for(const path of selected.slice(1)){
          const diff=affected.filter(k=>JSON.stringify(base[k])!==JSON.stringify(path.profile[k]));
          if(JSON.stringify(base.electronics?.receiver)!==JSON.stringify(path.profile.electronics?.receiver))diff.push('receiver electronics');
          if(diff.length)el(summary,'p',path.name+' will adopt '+diff.map(k=>radioFields[k]?.[0]??k).join(', ')+'.','eq-warning');
        }
        el(summary,'p',shared.checked?'Each active signal is evaluated through the selected receiver channel. Remove any manual copies under Additional signals before connecting.':'Interference and propagation remain local to each path.');
      }
      radios.onchange=primary.onchange=shared.onchange=preview;preview();
    }
    target.onchange=update;update();
    apply('Create shared system',(p,createId)=>{
      const result=shareEquipment(p,read(),{name:name.value.trim(),interference:shared.checked,makeId:createId});
      p.lab=result.lab;return result.id;
    });
  }
  function edit(n,area=host){
    w.propertyId=n?.id;
    const top=el(area,'div','','sd-pair');
    const kind=select(top,'Object type','kind',types,n?.op);
    kind.disabled=!!n;
    const name=input(top,'Name','name',n?.name??types[kind.value],'text',{maxLength:100});
    const panel=el(area,'div');
    function form(){
      note('');panel.replaceChildren();
      const op=kind.value,spec=hardware[op];
      if(!n)name.value=spec.label;
      if(!n&&spec.parent&&!parts.some(x=>x.op===spec.parent)){
        const missing=[];
        for(let key=spec.parent;key&&!parts.some(x=>x.op===key);key=hardware[key].parent)missing.unshift(key);
        const first=missing[0];
        el(panel,'h3','Set up the supporting equipment first');
        el(panel,'p',[...missing,op].map(k=>types[k]).join(' → '));
        el(panel,'p','Save each component on the same platform. Then return to Insert component to add the next one.');
        bar.replaceChildren();
        btn(bar,'Cancel',w.close);
        btn(bar,'Create '+types[first],()=>{kind.value=first;form();},'primary');
        if(availablePaths.length)btn(panel,'Use an existing link instead',()=>open('connect'));
        return;
      }
      const p=normalizeLink(n?{...n.hardware,...n.params}:{frequencyMHz:2200,rxMHz:2200,noiseModel:'figure',service:'passive'});
      const properties=el(panel,'div','','sd-pair');
      const inputs={},sources=[];
      let platform,device,mount;
      if(op==='rfEnvironment'){
        el(panel,'h3','Included emissions');
        el(panel,'p','The desired signal is excluded automatically. Signals are evaluated at a common reception time. A display overlay alone has no effect.');
        const list=el(panel,'div');
        for(const s of parts.filter(x=>x.op==='rfSignal')){
          const box=checkbox(list,'source-'+s.id,s.name,Object.values(n?.refs??{}).includes(s.id));
          sources.push([s.id,box]);
        }
        if(!sources.length)el(list,'p','Add emitted signals to include interference. A standalone environment can still supply propagation and noise.');
      }else{
        const choices=spec.parent?sites.filter(s=>parts.some(x=>x.op===spec.parent&&x.refs.parent===s.id)):sites;
        platform=select(properties,'Mounted on','parent',options(choices),n?.refs.parent??current?.refs?.parent??current?.id);
        platform.disabled=!!n;
        const position=el(properties,'div');
        function parentFields(){
          position.replaceChildren();
          if(spec.parent){
            const list=parts.filter(x=>x.op===spec.parent&&x.refs.parent===platform.value);
            device=select(position,types[spec.parent],'device',options(list),n?.refs.device??current?.id);
            if(!list.length){
              btn(position,'Create '+types[spec.parent],()=>{open('new');const field=host.querySelector('[name=kind]');field.value=spec.parent;field.onchange();});
            }
          }
          if(op==='rfTransmitter'||op==='rfFrontEnd'){
            mount=select(position,'RF antenna','mount',{'':'Inline pattern',...options(nodes.filter(x=>x.op==='rfAntenna'&&x.refs.parent===platform.value))},n?.refs.mount);
            mount.required=false;
          }
        }
        platform.onchange=parentFields;parentFields();
      }
      const fields=el(panel,'div','','sd-pair');
      if(op==='rfTransmitter'||op==='rfFrontEnd'){
        const key=op==='rfTransmitter'?'txPattern':'rxPattern';
        const box=el(panel,'details');
        el(box,'summary','Inline antenna pattern');
        const field=inputs[key]=el(el(box,'label','Azimuth °, off-axis °, relative gain dB','field'),'textarea');
        field.name=key;field.rows=4;field.value=p[key].map(row=>row.join(', ')).join('\n');
        el(box,'p','Leave empty for constant gain. Each azimuth cut must cover 0° to 180° with matching angles. An assigned RF antenna overrides inline settings.');
      }
      for(const k of spec.menus){
        const [label,opts]=radioMenus[k];inputs[k]=select(fields,label,k,opts,p[k]);
      }
      if(op==='rfSignal'){
        el(panel,'p','The availability window uses reception UTC for all links sharing this signal. Leave dates empty for continuous availability.');
        inputs.service=select(fields,'Spectrum width','service',{passive:'Specified signal bandwidth',data:'Symbol rate and roll-off'},p.service);
        for(const k of ['start','end'])inputs[k]=input(fields,(k==='start'?'Start':'End')+' · UTC',k,date(p[k]),'datetime-local',{required:false,step:'.001'});
      }
      for(const key of spec.fields){
        const [title,unit,,min,max]=radioFields[key];
        inputs[key]=input(fields,title+(unit?' · '+unit:''),key,p[key],'number',{min,max});
      }
      if(op==='rfEnvironment'){
        for(const key of ['atmosphere','environment']){
          const utc=key==='environment';
          const label=el(panel,'label',utc?'UTC, rain mm/h, clear sky dB, in-band interference dBW':'Frequency MHz, added zenith dB, added antenna K','field');
          const field=inputs[key]=el(label,'textarea');field.name=key;field.rows=3;
          field.value=p[key].map(row=>row.map((v,i)=>utc&&!i?date(v)+'Z':v).join(', ')).join('\n');
        }
      }
      const readAdvanced=spec.modules.length?mountElectronics(panel,p,spec.modules):null;
      const readEnv=op==='rfEnvironment'?mountEnvironment(panel,p):null;
      if(n){
        const links=paths.filter(path=>g.walk(path.id).has(n.id));
        const effects=el(panel,'div','','eq-summary');
        el(effects,'h3',links.length+' affected RF paths');
        for(const path of links)el(effects,'p',path.name);
        if(!links.length)el(effects,'p','Choose this equipment when editing another component or a link.');
      }
      function draft(key){
        const raw={},refs={};
        if(platform){
          if(!platform.value)throw Error('Choose a compatible platform.');
          refs.parent=platform.value;
          if(device&&!device.value)throw Error('Create a compatible '+types[spec.parent]+' first.');
          if(device)refs.device=device.value;
          if(mount?.value)refs.mount=mount.value;
        }
        let i=0;
        for(const [key,box] of sources)if(box.checked){
          if(i>=sourceKeys.length)throw Error('Choose at most '+sourceKeys.length+' emitted signals.');
          refs[sourceKeys[i++]]=key;
        }
        for(const [key,input] of Object.entries(inputs)){
          if(!input.reportValidity())throw Error('Review '+(radioFields[key]?.[0]??key)+'.');
          raw[key]=input.type==='number'?input.valueAsNumber:input.type==='datetime-local'?available(input.value):
            input.tagName==='TEXTAREA'?table(input.value,key==='environment'):input.value;
        }
        if(readAdvanced)raw.electronics=readAdvanced();
        if(readEnv)raw.rfEnvironment=readEnv();
        return hardwareNode(key,name.value,op,refs,raw);
      }
      radioSource(panel,key=>{
        if(key==='dependents'){
          const linked=paths.filter(p=>g.walk(p.id).has(n.id));
          return radioRun(project,'equipment-dependents',{saved:n,paths:linked},linked,[n.id]);
        }
        const item=draft(n?.id??'unsaved');
        return radioRun(project,'equipment',{draft:item},[],Object.values(item.refs));
      },ctx);
      rfExport(panel,'RF equipment',{
        properties:{label:'Current equipment properties',source:()=>({rows:propertyRows(draft(n?.id??'unsaved'))})},
        connections:{label:'Current connections',source:()=>({rows:[
          ['role','object','id'],...Object.entries(draft(n?.id??'unsaved').refs).map(([role,key])=>[role,g.objects.get(key)?.name,key])
        ]})},
        dependents:n&&{label:'Saved dependent paths',source:()=>({rows:[
          ['path','id','carrier_MHz','tuning_MHz'],...paths.filter(p=>g.walk(p.id).has(n.id)).map(p=>[p.name,p.id,p.profile.frequencyMHz,p.profile.rxMHz])
        ]})}
      });
      apply(n?'Apply equipment changes':'Insert equipment',(next,createId)=>{
        const key=n?.id??createId(),entry=draft(key);
        const list=next.lab.nodes;
        if(n)list[list.findIndex(a=>a.id===key)]=entry;else list.push(entry);
        return key;
      });
    }
    kind.onchange=form;form();
  }
  for(const [key,title] of Object.entries({connect:'Share existing links',new:'Insert component',properties:'Properties'})){
    const tab=btn(tabs,title,()=>open(key,current));tab.dataset.tab=key;
    tab.disabled=key==='properties'&&!parts.length;
  }
  open(id||current?.hardware?'properties':availablePaths.length?'connect':parts.length?'properties':'new',current);
}
