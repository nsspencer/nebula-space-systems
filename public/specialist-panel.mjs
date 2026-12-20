import {specialistSources,specialistCatalog,runSpecialist} from './specialist-dispatch.mjs';
import {bindSpecialist,specialistStatus,refreshSpecialists} from './specialist-bindings.mjs';
import {newId} from './scenario-contract.mjs';

export function openSpecialists(ctx){
  const {windowFor,el,btn,select,input}=ctx;
  const w=windowFor('specialist','Study outputs','wide');
  const catalog=new Map(specialistCatalog().map(row=>[row.id,row]));
  let current,result,controller,sourceValue='',channelId,spectrumTime;
  const copyTitle=(name,behavior)=>name.slice(0,90)+' · '+(behavior==='live'?'Live':'Frozen');
  const status=(message,error=false)=>{
    w.notice.textContent=message;
    w.notice.classList.toggle('error',error);
  };
  function clear(){controller?.abort();controller=null;}
  w.dispose=clear;
  const key=({id,source})=>id+'/'+source;
  function render(message=''){
    current=ctx.project;
    const p=current,g=ctx.graph,bindings=specialistStatus(p,g),sources=specialistSources(p);
    const stale=bindings.filter(s=>s.state!=='current');
    const body=w.body;
    body.replaceChildren();
    status(message);
    const actions=el(body,'div','','sd-actions');
    const refresh=btn(actions,'Refresh stale',()=>run(async options=>{
      const next=await refreshSpecialists(p,options);
      if(next.updated.length)await commit(next.project,ctx.selected,'Refresh study outputs');
      result=null;
      render('Refreshed '+next.updated.length+' channels. Frozen copies were preserved.');
    }),'primary');
    refresh.disabled=!stale.length;
    const cancel=btn(actions,'Cancel run',()=>controller?.abort());cancel.hidden=true;
    el(actions,'span',bindings.length+' live · '+stale.length+' require review');
    const listed=el(body,'div');
    for(const b of bindings){
      const row=el(listed,'div','','specialist-line');
      row.dataset.binding=b.id;
      btn(row,b.name,()=>ctx.explore({id:b.id,page:'properties'})).title=b.id;
      const state=el(row,'strong',b.state,'specialist-label');
      state.dataset.state=b.state;
      const identity=el(row,'div','','specialist-spec');
      el(identity,'span',b.quantity+' · '+b.request.source+(Number.isSafeInteger(b.request.at)?' · '+new Date(b.request.at).toISOString():''));
      el(identity,'small',b.id+' · '+b.revision);
      if(b.reason)el(identity,'small',b.reason);
      if(b.state==='stale')btn(row,'Refresh this',()=>run(async options=>{
        const next=await refreshSpecialists(p,{...options,ids:[b.id]});
        await commit(next.project,b.id,'Refresh '+b.name);
        result=null;render('Refreshed '+b.name+'.');
      }));
    }
    const frozen=g.lab.nodes.filter(n=>n.origin&&!n.specialist&&catalog.has(n.origin.domain));
    if(frozen.length){
      const details=el(body,'details','','specialist-history');
      el(details,'summary',frozen.length+' frozen study copies');
      for(const n of frozen){
        const row=el(details,'div','','specialist-line');
        btn(row,n.name,()=>ctx.explore({id:n.id,page:'properties'}));
        el(row,'span',n.origin.quantity+' · '+n.origin.revision);
      }
    }
    el(body,'h3','Bind a study output');
    el(body,'p','Run applied study settings, then add an output to the Workbench. Live links track their inputs and block stale values. Frozen copies retain their original samples and run settings.');
    if(p.lab?.nodes?.some(n=>n.chain?.mode==='adaptive')){
      const bar=el(body,'div','','sd-actions');
      btn(bar,'Spectrum analyzer…',()=>ctx.command('rfSpectrum'));
      btn(bar,'Receiver operations…',()=>ctx.command('rfOperations'));
      btn(bar,'RF coverage & trades…',()=>ctx.command('rfStudy'));
    }
    if(!sources.length){
      el(body,'p','Apply a study first. Available models include '+[...catalog.values()].map(x=>x.label).join(', ')+'.');
      const shortcuts=el(body,'div','','sd-actions');
      btn(shortcuts,'Navigation & timing…',()=>ctx.command('pnt'));
      btn(shortcuts,'Spacecraft systems…',()=>ctx.command('vehicleSystems'));
      return;
    }
    if(!sources.some(s=>key(s)===sourceValue))sourceValue=key(sources.find(s=>s.source===ctx.selected)??sources[0]);
    const field=select(body,'Applied study','studySource',Object.fromEntries(sources.map(s=>[key(s),
      catalog.get(s.id).label+' · '+s.name+' ('+s.source+')'])),sourceValue,true);
    field.onchange=()=>{sourceValue=field.value;channelId='';result=null;render();};
    const {id,source}=sources.find(s=>key(s)===sourceValue);
    const request={id,source};
    let center;
    if(id==='rf-spectrum'){
      if(!(spectrumTime>=p.start&&spectrumTime<=p.end))spectrumTime=p.start+Math.floor((p.end-p.start)/2);
      center=input(body,'Waterfall center · UTC','studyAt',new Date(spectrumTime).toISOString().slice(0,-1),'datetime-local');
      center.step='0.001';
      center.min=new Date(p.start).toISOString().slice(0,-1);
      center.max=new Date(p.end).toISOString().slice(0,-1);
      center.oninput=()=>{result=null;pick();};
      request.at=spectrumTime;
    }
    const runBar=el(body,'div','','sd-actions');
    btn(runBar,'Run study',()=>run(async options=>{
      if(center){
        const t=Date.parse(center.value.replace(/Z$/i,'')+'Z');
        if(!Number.isSafeInteger(t)||t<p.start||t>p.end)throw Error('Choose a UTC center inside the scenario.');
        request.at=spectrumTime=t;
      }
      result=await runSpecialist(p,request,options);
      if(ctx.project!==p){result=null;throw Error('The study changed. Run again with updated inputs.');}
      render('Run '+result.run.revision+' · '+result.fields.length+' available outputs.');
    }),'primary');
    el(runBar,'span',catalog.get(id).description,'specialist-spec');
    const bindingsUI=el(body,'div');
    function pick(){
      bindingsUI.replaceChildren();
      if(!result)return;
      const rows=result.fields.map(f=>f.study.metadata);
      const quantity=select(bindingsUI,'Output','studyQuantity',Object.fromEntries(rows.map(m=>[m.quantity,
        m.name+' · '+m.unit+' · '+m.quantity])),rows.some(r=>r.quantity===channelId)?channelId:rows[0].quantity,true);
      const description=el(bindingsUI,'p');
      const pair=el(bindingsUI,'div','','sd-pair');
      const mode=select(pair,'Behavior','studyBehavior',{live:'Live · refresh when inputs change',frozen:'Frozen · preserve this run'},'live');
      const stable=input(pair,'Stable ID','studyId','study-'+newId().slice(0,10));
      const label=input(bindingsUI,'Display name','studyName','');
      function selectChannel(){
        const m=rows.find(r=>r.quantity===quantity.value);
        channelId=m.quantity;label.value=copyTitle(m.name,mode.value);
        description.textContent=[m.frame,m.interpolation,m.outside==='missing'?'Outside span is missing':'Constant value',
          new Date(m.start).toISOString()+' — '+new Date(m.end).toISOString()].join(' · ');
      }
      quantity.onchange=selectChannel;selectChannel();
      mode.onchange=()=>{
        const m=rows.find(r=>r.quantity===quantity.value);
        if(['live','frozen'].some(kind=>label.value===copyTitle(m.name,kind)))label.value=copyTitle(m.name,mode.value);
      };
      const buttons=el(bindingsUI,'div','','sd-actions');
      btn(buttons,'Bind output',()=>run(async options=>{
        const next=await bindSpecialist(p,{request,quantity:quantity.value,id:stable.value.trim(),name:label.value.trim(),
          behavior:mode.value},{...options,result});
        await commit(next.project,next.selected,'Bind study output');
        render('Bound '+next.selected+' · '+next.revision+'. Use this scalar in a report, expression, threshold or analysis.');
      }),'primary');
      btn(buttons,'Report Designer…',()=>run(async ({signal})=>{
        await ctx.designStudy([result.fields.find(f=>f.study.metadata.quantity===quantity.value)],{signal});
        status('Opened a frozen copy of the selected output.');
      }));
      if(ctx.selected&&g.items.get(ctx.selected)?.origin)btn(buttons,'Explore bound output',()=>ctx.explore({id:ctx.selected}));
    }
    pick();
    async function commit(next,selection,label){
      if(ctx.project!==p||!body.isConnected||controller?.signal.aborted)throw Error('The scenario changed. Run again with updated inputs.');
      next.workspace.desk=ctx.snapshot().workspace.desk;
      await ctx.change(next,selection,label);
    }
    async function run(task){
      if(controller)return;
      const active=controller=new AbortController();
      const prior=[...body.querySelectorAll('button,input,select')].filter(b=>!b.disabled&&b!==cancel);
      for(const b of prior)b.disabled=true;
      cancel.hidden=false;
      try{
        status('Checking study inputs…');
        await task({signal:active.signal,onProgress:({fraction,stage})=>status(stage+' · '+Math.round(100*fraction)+'%')});
      }catch(e){status(active.signal.aborted?'Cancelled. No study result applied.':e.message,true);}
      finally{
        if(controller===active)controller=null;
        for(const b of prior)b.disabled=false;
        cancel.hidden=true;
      }
    }
  }
  w.sync=()=>{
    if(!controller&&current!==ctx.project){
      result=null;render('Updated study status for the new scenario revision.');
    }
  };
  render();
  return w;
}
