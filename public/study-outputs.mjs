// Window-owned, lazy providers. The worker receives metadata for searches and
// only the chosen columns for bindings. A saved consumer owns its own samples.
const numeric=x=>typeof x==='boolean'?Number(x):Number.isFinite(x)?x:null;
const finiteTime=t=>Number.isSafeInteger(t)&&Number.isFinite(new Date(t).getTime());
const providers=new WeakMap();
// Keep paging closures browser-local. They do not cross worker, project or
// command boundaries, and disappear when their owning result is released.
export function studySamples(field){
  const read=providers.get(field);
  if(!read)throw Error('Study output is no longer available.');
  return read;
}
export function studyFields(run,batches){
  if(!run?.revision||!run.source||!run.domain)return [];
  const fields=[];
  for(const batch of batches){
    const {id,title,rows,summary,columns,frame=run.domain,time=r=>r.time,gapSeconds=0}=batch;
    const timed=!!rows,count=rows?.length;
    if(timed&&!count)continue;
    const row=batch.at??(i=>rows[i]);
    const start=timed?time(row(0),0):batch.window?.start??run.start;
    const end=timed?time(row(count-1),count-1):batch.window?.end??run.end;
    if(!finiteTime(start)||!finiteTime(end)||end<start)continue;
    for(const [k,[label,unit='1',interpolation='linear',get=r=>r[k]]] of Object.entries(columns)){
      const value=timed?null:numeric(get(summary));
      if(!timed&&value==null)continue;
      const operation=timed?'measurements':'constant',quantity=id+'/'+k;
      const key='study:'+run.revision+':'+quantity;
      const name=label+' · '+title,group=run.domain+' · '+title;
      const metadata={id:key,name,group,unit,type:'scalar',operation,domain:run.domain,source:run.source,
        frame,quantity,start,end,revision:run.revision,referenceOrbit:run.settings?.referenceOrbit,
        behavior:timed?'frozen samples':'frozen value',interpolation:timed?interpolation:'constant',
        outside:timed?'missing':'constant',gapSeconds:timed?gapSeconds:undefined};
      const resolve=()=>{
        if(!timed)return {run,params:{value,unit}};
        let prev=-Infinity,valid=0;
        const lines=new Array(count);
        for(let i=0;i<count;i++){
          const r=row(i),t=time(r,i),v=numeric(get(r,i));
          if(!finiteTime(t)||t<=prev)throw Error(name+' needs distinct increasing UTC times. Check row '+(i+1)+'.');
          prev=t;
          if(v!=null)valid++;
          lines[i]=new Date(t).toISOString()+','+(v??'NA');
        }
        if(!valid)throw Error(name+' has no numeric samples for this run.');
        return {run,params:{source:('Frozen '+run.domain+' · '+run.revision+' · '+title).slice(0,120),
          frame:frame.slice(0,100),unit,csv:lines.join('\n'),gapSeconds,interpolation,outside:'missing'}};
      };
      const samples={run,timed,count:timed?count:1,at:i=>{
        if(!timed)return {value};
        const r=row(i);
        return {time:time(r,i),value:numeric(get(r,i))};
      }};
      fields.push({key,owner:run.source,caption:name,unit,group,description:quantity+' · '+frame,
        node:{id:'',op:operation,type:'scalar',name:name.slice(0,100),refs:{}},study:{metadata,resolve}});
      providers.set(fields.at(-1),samples);
    }
  }
  return fields;
}
export function packStudyFields(fields,document){
  const commands=Array.isArray(document?.commands)?document.commands:[];
  const keys=new Set(commands.filter(c=>c?.action==='bindQuantity').map(c=>c.key));
  const inventory=commands.some(c=>c?.action==='providers');
  return fields.filter(f=>inventory||keys.has(f.key)).map(f=>({...f,study:{
    metadata:f.study.metadata,payload:keys.has(f.key)?f.study.resolve():undefined}}));
}
const windowStudyFields=w=>typeof w.studyOutputs==='function'?w.studyOutputs():w.studyOutputs??[];
export function offerStudyFields(ctx,w,fields,bar){
  w.studyOutputs=fields;
  if(!bar)return;
  let button=bar.querySelector('[data-open-results]');
  if(!button){
    button=ctx.btn(bar,'Browse outputs',async()=>{
      const outputs=windowStudyFields(w);
      await ctx.explore({scope:'studies',revision:outputs[0]?.study.metadata.revision});
    });
    button.dataset.openResults='';
  }
  let design=bar.querySelector('[data-study-design]');
  if(!design){
    design=ctx.btn(bar,'Report Designer…',()=>{
      const picker=bar.querySelector('[data-study-picker]');
      if(picker){picker.remove();return}
      const choices=windowStudyFields(w);
      if(!choices.length)throw Error('No output fields available for this run.');
      const box=ctx.el(bar,'div','','sd-source');
      box.dataset.studyPicker='';box.style.flexBasis='100%';
      ctx.el(box,'small','Select one or more fields on the same UTC clock. Constant values repeat on each row.');
      const search=ctx.el(box,'input');search.type='search';search.placeholder='Find an output…';
      search.setAttribute('aria-label','Find study output');
      const select=ctx.el(box,'select');select.multiple=true;select.size=Math.min(8,choices.length+1);
      select.style.cssText='width:100%;height:auto;margin:6px 0';
      select.setAttribute('aria-label','Study columns');
      for(const [i,{study:{metadata:m}}] of choices.entries())select.add(new Option(m.name+' · '+m.unit+' · '+m.quantity,String(i),false,i===0));
      search.oninput=()=>{
        const q=search.value.trim().toLowerCase();
        for(const option of select.options){
          option.hidden=!option.text.toLowerCase().includes(q);
          if(option.hidden)option.selected=false;
        }
      };
      let pending;
      const open=ctx.btn(box,'Open selection',async()=>{
        if(pending)return;
        pending=new AbortController();open.disabled=true;stop.hidden=false;
        try{
          await ctx.designStudy(Array.from(select.selectedOptions,o=>choices[+o.value]),pending);
          box.remove();
        }catch(e){if(e.name!=='AbortError')w.notice.textContent=e.message}
        finally{pending=null;open.disabled=false;stop.hidden=true}
      },'primary');
      const stop=ctx.btn(box,'Stop',()=>pending?.abort());stop.hidden=true;
      search.focus();
    });
    design.dataset.studyDesign='';
  }
  const lazy=typeof fields==='function';
  design.hidden=!lazy&&!fields.length;
  button.hidden=!lazy&&!fields.length;
  button.title='Explore '+(lazy?'':fields.length+' ')+'quantities from the last completed run. Save a view to retain its frozen inputs.';
}
