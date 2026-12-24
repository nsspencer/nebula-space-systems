// Navigation over the same reviewed graph used by the automation tools.
// This panel never evaluates a formula to infer dependencies or freshness.
const review=new Set(['stale','unavailable','cycle','uncomputed']);
const needsReview=node=>node.blocked||review.has(node.state);
const status=node=>node?.blocked?'Blocked':({current:'Current',stale:'Stale',unavailable:'Unavailable',cycle:'Cycle',
  uncomputed:'Not run',frozen:'Frozen'}[node?.state]??node?.state??'Unknown');
const label=n=>n.name||n.id;
const fields=id=>id.slice(id.indexOf(':')+1);
const many=(n,word)=>n+' '+word+(n===1?'':'s');

export function traceDependencies(graph,id){
  const index=new Map(graph.nodes.map(n=>[n.id,n]));
  const incoming=new Map(),consumers=new Set();
  for(const edge of graph.edges){
    if(!incoming.has(edge.to))incoming.set(edge.to,new Set());
    incoming.get(edge.to).add(edge.from);
    if(edge.from===id)consumers.add(edge.to);
  }
  // Follow edges backwards only. A producer's other consumers must not be
  // recomputed just because this analyst wants to refresh a single branch.
  const upstream=new Set(),todo=[id];
  while(todo.length){
    const next=todo.pop();
    if(upstream.has(next))continue;
    upstream.add(next);
    for(const input of incoming.get(next)??[])todo.push(input);
  }
  const impact=(graph.effects??[]).filter(entry=>entry.id!==id);
  const pending=(graph.refresh??[]).filter(key=>upstream.has(key));
  const problems=(graph.blockers??[]).filter(entry=>upstream.has(entry.id));
  const cycles=(graph.cycles??[]).filter(path=>path.some(key=>upstream.has(key)));
  const stale=(graph.stale??[]).find(item=>item.id===id);
  return {index,node:index.get(id),inputs:[...(incoming.get(id)??[])],consumers:[...consumers],
    impact,pending,problems,cycles,stale};
}

// Limit rendered DOM, not the amount of evidence the analyst can inspect.
const pageSize=24;
export function scienceDependencies(ui){
  const {ctx:{el},body,button,row,field,select,safe,notice,sessionCall}=ui;
  const root=el(body,'div','','sci-dependencies');
  const description=el(root,'div','','sci-note');
  const tools=row(root);
  const search=field(tools,'Find by name or ID','','search');
  const filter=select(tools,'Show',[['all','All objects'],['review','Needs review'],['links','Live links'],
    ['analysis','Analyses'],['wb','Workbench'],['data','Saved data & runs']],'all');
  const choices=el(root,'div','','sci-options');
  const content=el(root,'div','','sci-detail');
  content.setAttribute('aria-live','polite');
  let disposed=false,sequence=0,graph,focus,revision;
  const link=n=>n?.link??(n?.id.startsWith('wb:')?links.get(n.id):null);
  let links;
  const filtered=n=>{
    switch(filter.value){
      case 'review':return needsReview(n);
      case 'links':return !!link(n);
      case 'analysis':return n.id.startsWith('analysis:');
      case 'wb':return n.id.startsWith('wb:');
      case 'data':return ['dataset','study','run'].includes(n.kind);
      default:return true;
    }
  };
  function page(host,items,render,size=pageSize,start=0){
    const itemsHost=el(host,'div'),pager=row(host);
    function draw(offset){
      itemsHost.replaceChildren();pager.replaceChildren();
      render(itemsHost,items.slice(offset,offset+size));
      if(items.length<=size){pager.hidden=true;return}
      button(pager,'Previous',()=>draw(offset-size)).disabled=offset===0;
      el(pager,'small',(offset+1)+'–'+Math.min(items.length,offset+size)+' of '+items.length);
      button(pager,'Next',()=>draw(offset+size)).disabled=offset+size>=items.length;
    }
    draw(start);
  }
  function updateChoices(){
    if(!graph)return;
    choices.replaceChildren();
    const words=search.value.toLowerCase().trim().split(/\s+/);
    const matches=graph.nodes.filter(n=>filtered(n)&&words.every(w=>(label(n)+' '+n.id+' '+n.kind).toLowerCase().includes(w)));
    if(!matches.length){el(choices,'p','No matches. Change the search or filter.');return}
    const size=100,offset=Math.floor(Math.max(0,matches.findIndex(n=>n.id===focus))/size)*size;
    page(choices,matches,(host,subset)=>{
      const selected=subset.some(n=>n.id===focus);
      const options=subset.map(n=>[n.id,label(n)+' · '+n.id+' · '+status(n)]);
      if(!selected)options.unshift(['','Select a source or consumer']);
      const choice=select(host,'Trace object',options,selected?focus:'');
      choice.onchange=safe(()=>choice.value&&show(choice.value));
    },size,offset);
  }
  search.oninput=filter.onchange=updateChoices;
  function draw(){
    content.replaceChildren();
    const {index,node,inputs,consumers,impact,pending,cycles,stale,problems}=traceDependencies(graph,focus);
    if(!node)return;
    const name=id=>index.has(id)?label(index.get(id)):id;
    const jump=(host,id,text=name(id))=>{
      const b=button(host,text,()=>{filter.value='all';search.value='';return show(id)},'sci-jump');
      b.title=id;b.disabled=!index.has(id);b.setAttribute('data-dependency',id);
      return b;
    };
    const path=(host,ids=[])=>{
      const trail=el(host,'div','','sci-path');
      for(const [i,id] of ids.entries()){
        if(i)el(trail,'span','→');
        jump(trail,id);
      }
    };
    const section=(caption,open=false)=>{
      const view=el(content,'details');view.open=open;el(view,'summary',caption);return view;
    };
    const deck=el(content,'div','','sci-trace');
    const group=(title,ids)=>{
      const lane=el(deck,'section');
      el(lane,'small',title+' · '+ids.length);
      if(!ids.length)el(lane,'p','None','sci-note');
      else page(lane,ids,(host,items)=>{
        for(const id of items)jump(host,id,name(id)+' · '+status(index.get(id)));
      },6);
    };
    group('Inputs',inputs);
    const center=el(deck,'section','','sci-focus');
    el(center,'small',link(node)?'Live Workbench link':node.engine??node.kind);
    el(center,'h3',label(node));
    el(center,'code',node.id);
    el(center,'p',status(node),needsReview(node)?'sci-warn':'sci-note');
    group('Used by',consumers);
    if(graph.warning)el(content,'p',graph.warning,'sci-warn');
    const reason=node.reason||stale?.reason;
    if(reason)el(content,'p',reason,needsReview(node)?'sci-warn':'sci-note');
    if(stale?.path?.length>1)path(content,stale.path);
    if(link(node)){
      const {analysis,output,column}=link(node);
      el(content,'p','Reads '+[analysis,output,column].filter(Boolean).join(' → ')+'. Values stay fixed until you refresh this link.');
    }
    for(const cycle of cycles){el(content,'strong','Circular dependency','sci-warn');path(content,cycle)}
    const upstream=problems.filter(item=>item.id!==node.id);
    if(upstream.length){
      const warnings=section('Upstream issues · '+upstream.length);
      page(warnings,upstream,(host,items)=>{
        for(const item of items){
          el(host,'p',name(item.id)+' · '+(item.reason||status(index.get(item.id))),'sci-warn');
          if(item.path?.length>1)path(host,item.path);
        }
      });
    }
    if(pending.length){
      const plan=section('Refresh order · '+many(pending.length,'live link'),true);
      page(plan,pending,(host,ids)=>{
        for(const id of ids){
          const n=index.get(id),line=row(host);
          jump(line,id,name(id));
          el(line,'span',n?.reason??status(n),'sci-note');
        }
      });
    }
    const actions=row(content);
    const valid=()=>{
      if(disposed||focus!==node.id||ui.revision()!==revision)throw Error('The scenario changed. Reopen Dependencies and review the latest impact.');
    };
    const definition=node.id.startsWith('analysis:')&&ui.ctx.project.science?.definitions.find(d=>d.id===fields(node.id));
    if(definition)button(actions,'Open definition',()=>{valid();ui.load(definition)});
    if(pending.length&&!cycles.length&&(definition||link(node))){
      const saved=definition?'Recalculate '+label(node)+' using its saved definition.':'Update the saved values of '+label(node)+'.';
      const refresh=button(actions,definition?'Refresh affected links':'Refresh link',async()=>{
        valid();
        if(!confirm(saved+' Refresh '+many(pending.length,'upstream or selected link')+' in the order shown? Any Python code requires separate approval.'))return;
        valid();
        await ui.run(definition?{id:definition.id,refresh:true,revision}:{mode:'refresh',id:fields(node.id),revision});
      },'sci-primary');
      refresh.disabled=definition?.engine==='external'||problems.some(p=>index.get(p.id)?.state==='unavailable');
      if(refresh.disabled)el(content,'p','Resolve unavailable inputs or use the external SDK before refreshing.','sci-warn');
    }
    if(link(node))button(actions,'Freeze copy',async()=>{
      valid();
      const args={mode:'detach',id:fields(node.id),revision};
      await sessionCall(args);
      valid();
      if(!confirm('Freeze '+label(node)+' at its last stored values? This disconnects the live source. '+many(impact.length,'downstream object')+' will read the frozen values.'))return;
      await sessionCall({...args,commit:true},'of_custom',true);
      if(!disposed){await show(node.id);notice('Link disconnected. Its stored values remain in Workbench.')}
    });
    const downstream=section('Downstream impact · '+many(impact.length,'object'),!!impact.length);
    if(!impact.length)el(downstream,'p','No other objects depend on this selection.','sci-note');
    else page(downstream,impact,(host,items)=>{
      for(const entry of items){
        const record=el(host,'div','','sci-route');
        path(record,entry.path??[entry.id]);
        const dependent=index.get(entry.id);
        if(dependent)el(record,'small',[status(dependent),dependent.reason].filter(Boolean).join(' · '));
      }
    });
  }
  async function show(id){
    const request=++sequence,at=ui.revision();
    const current=()=>!disposed&&sequence===request&&ui.revision()===at;
    let reply;
    try{reply=await sessionCall({mode:'graph',revision:at,...(id&&{focus:id})})}
    catch(error){
      if(!current())return;
      if(!id||error.code!=='MISSING_INPUT')throw error;
      // Another operator removed the focused object. Show the remaining graph.
      reply=await sessionCall({mode:'graph',revision:at});
    }
    if(!current())return;
    const all=reply.graph.nodes;
    if(!all.length){
      description.textContent='Save an analysis or create a Workbench object to inspect its dependencies.';
      choices.replaceChildren();content.replaceChildren();return;
    }
    if(!id||!all.some(n=>n.id===id)){
      id=(all.find(n=>n.state==='stale')??all.find(n=>n.kind==='analysis')??all[0]).id;
      reply=await sessionCall({mode:'graph',focus:id,revision:at});
      if(!current())return;
    }
    revision=at;graph=reply.graph;focus=ui.graphFocus=id;
    links=new Map((ui.ctx.project.lab?.nodes??[]).filter(n=>n.scienceLink).map(n=>['wb:'+n.id,n.scienceLink]));
    description.textContent=[many(graph.nodes.length,'object'),many(graph.nodes.filter(link).length,'live link'),
      graph.nodes.filter(needsReview).length+' to review','Saved definitions only'].join(' · ');
    updateChoices();draw();
  }
  description.textContent='Tracing dependencies…';
  safe(show)(ui.graphFocus);
  return ()=>{disposed=true};
}
