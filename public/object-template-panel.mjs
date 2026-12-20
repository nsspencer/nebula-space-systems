import {emptyTemplates,templateInspector,compatibleTemplate} from './object-templates.mjs';
import {registry} from './studio-registry.mjs';
import {newId} from './scenario-contract.mjs';

const caption=f=>f.title+(f.unit?' ('+f.unit+')':'');
const options=items=>Object.fromEntries(items.map(o=>[o.id,o.name+' · '+o.id]));
const numeric=(v,key)=>{
  if(!String(v).trim()||!Number.isFinite(Number(v)))throw Error('Enter a number for '+key+'.');
  return Number(v);
};
const pageSize=30;

// A matrix is a local draft. Preview executes the exact same v1 document as
// scripting, in the browser worker. Applying the preview commits one undo step.
export function openObjectTemplates(ctx){
  const {el,btn,input,select}=ctx;
  const w=ctx.windowFor('object-templates','Object templates','wide');
  const note=(text,error=false)=>{
    w.notice.textContent=text;
    w.notice.classList.toggle('error',error);
  };
  function render(current,message=''){
    const project=ctx.project,graph=ctx.graph,inspector=templateInspector(project,graph);
    const state=project.workspace?.objectTemplates??emptyTemplates();
    current??=state.bindings.find(b=>b.id===ctx.selected)?.templateId??state.templates[0]?.id??'';
    const template=state.templates.find(t=>t.id===current);
    const body=w.body;
    body.replaceChildren();note(message);
    const head=el(body,'div','','ot-row');
    const picker=select(head,'Template','template',{...options(state.templates),'':'New template…'},template?.id??'');
    picker.onchange=()=>render(picker.value);
    btn(head,'New template',()=>render(''));
    btn(head,'Refresh',()=>render(current,'Reopened saved values.'));
    const editor=el(body,'div','','ot-editor');
    const bar=el(body,'div','','ot-row ot-actions'),previewArea=el(body,'div','','ot-preview');
    let build,revision=0,expired=false;
    w.sync=()=>{
      if(!expired&&ctx.project!==project){
        expired=true;revision++;previewArea.replaceChildren();
        note('The scenario changed. Refresh to see current objects and values.',true);
      }
    };
    function dirty(){
      revision++;
      previewArea.replaceChildren();
      note('Draft changes · Preview before applying.');
    }
    function checkbox(parent,label,name,checked=false){
      const wrapper=el(parent,'label','','ot-check');
      const box=el(wrapper,'input');
      Object.assign(box,{type:'checkbox',name,checked});
      el(wrapper,'span',label);
      return box;
    }
    function number(host,f,value,name){
      const control=el(host,'input');
      Object.assign(control,{name,value,type:'number',step:f.integer?'1':'any'});
      control.setAttribute('aria-label',caption(f));
      control.title=[f.key,f.frame].filter(Boolean).join(' · ');
      if(f.min!=null)control.min=f.min;
      if(f.max!=null)control.max=f.max;
      return control;
    }
    function currentProject(){
      if(!w.shell.isConnected||!editor.isConnected||ctx.project!==project)
        throw Error('The scenario changed. Refresh this editor to check the latest values.');
    }
    async function preview(){
      try{
        currentProject();
        const commands=build();
        if(!commands.length)throw Error('Change a value, edit membership or choose an override first.');
        const sequence=++revision;
        previewArea.replaceChildren();
        note('Checking '+commands.length+' command(s) in the browser…');
        const result=await ctx.compute({mode:'actions',document:{version:1,commands}},ctx.snapshot());
        if(sequence!==revision||!editor.isConnected)return;
        currentProject();
        const changes=result.responses.flatMap(r=>r.changes);
        const roots=[...new Set(changes.map(c=>c.id))];
        const index=registry(project,graph);
        const {affected,preserved}=index.impact(roots);
        const row=el(previewArea,'div','','ot-row');
        const apply=btn(row,'Apply changes',async()=>{
          try{
            currentProject();
            if(sequence!==revision)return;
            apply.disabled=true;
            result.project.workspace.desk=ctx.snapshot().workspace.desk;
            await ctx.change(result.project,result.selected??ctx.selected,'Object templates');
            render(commands[0].templateId,'Applied · Undo with Ctrl+Z.');
          }catch(e){note(e.message,true);apply.disabled=false;}
        },'primary');
        const summary=roots.length+' objects changed · '+affected.length+' potential dependents · '+preserved.length+' frozen results preserved';
        el(row,'span',summary);
        const details=el(previewArea,'details');
        el(details,'summary','Review links, properties and commands');
        for(const c of changes)el(details,'div',index.label(c.id)+' · '+c.fields.join(', '));
        for(const o of affected)el(details,'div','↳ '+o.label+' · '+o.kind);
        el(details,'pre',JSON.stringify({version:1,commands},null,2));
        note('Validated · The scenario is unchanged until you apply.');
        apply.focus({preventScroll:true});
        apply.scrollIntoView({block:'nearest'});
      }catch(e){note(e.message,true);}
    }
    if(!template){
      const sources=inspector.candidates();
      if(!sources.length){
        el(editor,'p','Insert a spacecraft, site, instrument, RF antenna or calculation with an editable numeric property first.');
        return;
      }
      el(editor,'p','Copy selected settings into a reusable template. Linked properties follow its defaults until you override them.');
      const fields=el(editor,'div','','ot-grid');
      const source=select(fields,'Source object','source',options(sources),sources.find(o=>o.id===ctx.selected)?.id??sources[0].id,true);
      const name=input(fields,'Template name','templateName','');
      const key=input(fields,'Stable ID','templateId','t-'+newId().slice(0,10));
      const link=checkbox(editor,'Link the source to this template','linkSource',true);
      const row=el(editor,'div','','ot-row');
      el(row,'strong','Properties');
      const list=el(editor,'div','','ot-grid ot-fields');
      const checked=new Set();
      function fill(){
        list.replaceChildren();checked.clear();
        const o=inspector.inspect(source.value);
        for(const f of o.fields){
          const box=checkbox(list,f.title+' · '+f.value+' '+f.unit,f.key);
          box.parentElement.title=[f.key,f.frame].filter(Boolean).join(' · ');
          box.onchange=()=>{if(box.checked)checked.add(f.key);else checked.delete(f.key);};
        }
        if(!name.value)name.placeholder=o.name+' defaults';
      }
      source.onchange=fill;fill();
      btn(row,'All fields',()=>{for(const x of list.querySelectorAll('input')){x.checked=true;x.onchange();}dirty();});
      build=()=>[{action:'template',mode:'create',templateId:key.value.trim(),name:name.value.trim()||name.placeholder,
        id:source.value,keys:[...checked],ids:link.checked?[source.value]:undefined}];
      editor.addEventListener('input',dirty);
    }else{
      const {id:templateId,fields}=template;
      const command=(mode,spec={})=>({action:'template',mode,templateId,...spec});
      const members=state.bindings.filter(b=>b.templateId===templateId);
      const bindings=new Map(members.map(b=>[b.id,b]));
      const objects=inspector.candidates(template.kind).filter(o=>compatibleTemplate(template,o));
      const ids=new Set(bindings.keys()),models=new Map(),selection=new Set();
      const defaults=Object.fromEntries(fields.map(f=>[f.key,String(f.value)]));
      el(editor,'p','Edit the Defaults row to update linked values. Typing in a member cell creates a local override. Clear its checkbox to inherit again.');
      const tools=el(editor,'div','','ot-grid');
      const name=input(tools,'Template name','templateName',template.name);
      name.oninput=dirty;
      const browse=select(tools,'Rows','rows',{members:'Linked objects',available:'Available objects'},members.length?'members':'available');
      const filter=input(tools,'Find by name or ID','filter','','search');filter.required=false;
      const info=el(editor,'div','','ot-row');
      const actions=el(editor,'div','','ot-row ot-commands');
      const scroll=el(editor,'div','','ot-scroll');
      const pager=el(editor,'div','','ot-row');
      const remove=checkbox(editor,'Remove this template after detaching all members','removeTemplate');
      remove.onchange=dirty;
      let page=0;
      function model(o){
        if(!models.has(o.id)){
          const overrides=new Set(bindings.get(o.id)?.overrides??[]);
          const values=Object.fromEntries(o.fields.filter(f=>overrides.has(f.key)).map(f=>[f.key,String(f.value)]));
          models.set(o.id,{overrides,values});
        }
        return models.get(o.id);
      }
      function table(){
        for(const div of [info,actions,scroll,pager])div.replaceChildren();
        const available=browse.value==='available';
        const query=filter.value.trim().toLowerCase();
        const rows=objects.filter(o=>ids.has(o.id)!==available&&(o.name+' '+o.id).toLowerCase().includes(query));
        page=Math.min(page,Math.max(0,Math.ceil(rows.length/pageSize)-1));
        const shown=rows.slice(page*pageSize,(page+1)*pageSize);
        const count=el(info,'strong');
        const controls=[];
        function status(){
          count.textContent=ids.size+' linked · '+rows.length+' matching · '+selection.size+' selected';
          for(const button of controls)button.disabled=!selection.size;
          remove.disabled=!!ids.size;
          if(ids.size)remove.checked=false;
        }
        btn(info,'Select matching',()=>{for(const o of rows)selection.add(o.id);table();});
        btn(info,'Clear selection',()=>{selection.clear();table();});
        if(available)controls.push(btn(actions,'Link selected',()=>{
          for(const id of selection)ids.add(id);
          browse.value='members';filter.value='';page=0;selection.clear();dirty();table();
        }));
        else{
          controls.push(btn(actions,'Reset selected overrides',()=>{
            for(const o of objects)if(selection.has(o.id))model(o).overrides.clear();
            dirty();table();
          }));
          controls.push(btn(actions,'Detach selected',()=>{
            for(const id of selection)ids.delete(id);
            selection.clear();dirty();table();
          }));
        }
        status();
        const grid=el(scroll,'table'),header=el(el(grid,'thead'),'tr');
        el(header,'th','Object');
        for(const f of fields)el(header,'th',caption(f)).title=f.key+' · '+f.frame;
        const tbody=el(grid,'tbody');
        const shared=el(tbody,'tr','','ot-defaults');
        el(shared,'th','Defaults');
        const followers=new Map(fields.map(f=>[f.key,[]]));
        for(const f of fields){
          const input=number(el(shared,'td'),f,defaults[f.key],'default-'+f.key);
          input.oninput=()=>{
            defaults[f.key]=input.value;
            for(const follow of followers.get(f.key))follow();
            dirty();
          };
        }
        for(const o of shown){
          const row=el(tbody,'tr');row.dataset.member=o.id;
          const title=el(row,'th'),selected=checkbox(title,o.name,'select-'+o.id,selection.has(o.id));
          el(title,'small',o.id);
          selected.onchange=()=>{if(selected.checked)selection.add(o.id);else selection.delete(o.id);status();};
          const m=model(o);
          for(const f of fields){
            const key=f.key;
            const cell=el(row,'td');
            const actual=o.fields.find(f=>f.key===key).value;
            if(available){
              const out=el(cell,'span');
              const update=()=>{out.textContent=actual+' → '+defaults[key];};
              followers.get(key).push(update);update();continue;
            }
            const control=number(cell,f,'','member-'+key);
            const override=checkbox(cell,'Override','override-'+key);
            const update=()=>{
              const local=override.checked=m.overrides.has(key);
              control.value=local?m.values[key]:defaults[key];
              cell.classList.toggle('ot-local',local);
            };
            control.oninput=()=>{
              m.overrides.add(key);m.values[key]=control.value;override.checked=true;
              cell.classList.add('ot-local');dirty();
            };
            override.onchange=()=>{
              if(override.checked){m.values[key]=control.value;m.overrides.add(key);}
              else m.overrides.delete(key);
              update();dirty();
            };
            followers.get(key).push(()=>{if(!override.checked)update();});
            update();
          }
        }
        if(!rows.length)el(scroll,'p',available?'No other compatible objects match.':'No linked objects match. Choose Available objects to link more.');
        if(rows.length>pageSize){
          btn(pager,'Previous',()=>{page--;table();}).disabled=!page;
          el(pager,'span',(page*pageSize+1)+'–'+(page*pageSize+shown.length)+' of '+rows.length);
          btn(pager,'Next',()=>{page++;table();}).disabled=(page+1)*pageSize>=rows.length;
        }
      }
      browse.onchange=filter.oninput=()=>{page=0;selection.clear();table();};table();
      build=()=>{
        const commands=[];
        const detached=members.filter(b=>!ids.has(b.id)).map(b=>b.id);
        const linked=[...ids].filter(id=>!bindings.has(id));
        if(detached.length)commands.push(command('detach',{ids:detached}));
        if(remove.checked)return [...commands,command('remove')];
        const values={};
        for(const f of fields){
          const value=numeric(defaults[f.key],f.key);
          if(f.value!==value)values[f.key]=value;
        }
        const named=name.value.trim()!==template.name;
        if(named||Object.keys(values).length)commands.push(command('update',{...(named&&{name:name.value.trim()}),...(Object.keys(values).length&&{values})}));
        if(linked.length)commands.push(command('assign',{ids:linked}));
        const groups=new Map();
        function grouped(id,mode,patch){
          const key=JSON.stringify({mode,patch});
          if(!groups.has(key))groups.set(key,command(mode,{ids:[],...patch}));
          groups.get(key).ids.push(id);
        }
        for(const [id,m] of models){
          if(!ids.has(id))continue;
          const previous=bindings.get(id)?.overrides??[];
          const keys=previous.filter(k=>!m.overrides.has(k));
          if(keys.length)grouped(id,'reset',{keys});
          const local={};
          for(const key of m.overrides){
            const value=numeric(m.values[key],key);
            if(!previous.includes(key)||value!==inspector.fields(id).get(key).value)local[key]=value;
          }
          if(Object.keys(local).length)grouped(id,'override',{values:local});
        }
        return [...commands,...groups.values()];
      };
    }
    btn(bar,'Preview changes',preview,'primary');
    btn(bar,'Discard draft',()=>render(current,'Restored saved settings.'));
  }
  render();
}
