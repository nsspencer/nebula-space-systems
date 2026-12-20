// Links store IDs and selectors. Computed values belong to one evaluator
// and never become scenario data unless the user explicitly freezes a copy.
import {coverageInputs,coverageWithOverrides} from './definitions.mjs';
import {computeCoverage} from './coverage.mjs';
import {evaluateFigures} from './figures.mjs';
import {componentUnit,createEvaluator,operations} from './components.mjs';
import {aggregate,spatialRun,groupIssues} from './studio-spatial.mjs';
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const isEvent=n=>['condition','interval'].includes(n?.type);
const linked=n=>n.op==='liveScalar'||n.op==='liveIntervals';
const gridUnit=(grid,g)=>({duration:'s',coverage:'%',longestGap:'s',count:'events'}[grid.stat]??
  (isEvent(g.objects.get(grid.component))?'1':componentUnit(grid.component,g.objects)));

export function linkField(id,name,live,event=false){
  return {id,name:name.slice(0,100),type:event?'interval':'scalar',op:event?'liveIntervals':'liveScalar',params:{},refs:{},live};
}
export function bindLinks(project,g){
  const {objects,items,inputs,walk}=g,done=new Set(),active=new Set();
  function prepare(id){
    if(done.has(id))return;
    const n=objects.get(id);
    if(!n?.live)return;
    check(!active.has(id),'Circular live field dependency at '+n.name+'.');active.add(id);
    const link=n.live,source=items.get(link.source);
    check(linked(n)&&source&&typeof link.source==='string','Choose an existing result for '+n.name+'.');
    for(const input of inputs.get(id)){
      const deps=walk(input);
      check(!deps.has(id),'Circular live dependency at '+n.name+'.');
      for(const dep of deps)if(objects.get(dep)?.live)prepare(dep);
    }
    const group=items.get(link.group);
    if(link.group){
      check(group?.members?.length&&source.op&&walk(source.id).has(link.role),'Choose a valid group and role.');
      check(group.members.every(k=>objects.get(k).type===objects.get(link.role)?.type),'All members must match the role of '+n.name+'.');
      const problems=groupIssues(g,source.id,link.role,group.members);
      if(problems.length)throw Error(n.name+' · '+problems.join(' '));
      check(isEvent(source)?n.type==='interval'&&['any','all'].includes(link.reduction):
        source.type==='scalar'&&n.type==='scalar'&&['mean','min','max','sum'].includes(link.reduction),'Choose a compatible reduction.');
      n.linkUnit=componentUnit(source.id,objects);
    }else if(source.type==='report'){
      check(n.type==='scalar'&&source.channels.includes(link.column),'Choose a current report column for '+n.name+'.');
      check(['samples','mean','min','max','count'].includes(link.stat),'Choose a column statistic.');
      n.linkUnit=link.stat==='count'||isEvent(objects.get(link.column))?'1':componentUnit(link.column,objects);
    }else{
      check(n.type==='scalar'&&(source.definition||source.figure||source.type==='grid'&&source.coverageId),'Choose a coverage, figure or spatial field.');
      if(link.site){
        check(source.type==='grid'&&Number.isFinite(link.site.latitude)&&Number.isFinite(link.site.longitude),'Choose a valid grid location.');
        n.linkUnit=isEvent(objects.get(source.component))?'1':componentUnit(source.component,objects);
      }else n.linkUnit=source.definition?'%':source.figure?source.figure.unit:gridUnit(source,g);
    }
    // Non-enumerable factories stay out of serialization, style copies and
    // dependency keys. The object map passed in includes study overrides.
    Object.defineProperty(n,'linkReader',{value:args=>liveReader(project,g,n,source,group,args)});
    active.delete(id);done.add(id);
  }
  for(const n of objects.values()){
    check(linked(n)===!!n.live,'Use a valid linked result definition for '+n.name+'.');
    if(n.live)prepare(n.id);
  }
}
export function reportColumn(result,column,stat){
  const series=result.series.find(s=>s.id===column);
  check(series,'Report column missing. Reopen the source report.');
  const rows=result.times.map((t,i)=>{
    const v=series.values[i];
    return [t,Array.isArray(v)?Math.hypot(...v):v];
  });
  const valid=rows.filter(([,v])=>Number.isFinite(v));
  const value=stat==='count'?valid.length:!valid.length?null:stat==='mean'?
    valid.reduce((sum,[,v])=>sum+v,0)/valid.length:
    valid.reduce((best,[,v])=>stat==='min'?Math.min(best,v):Math.max(best,v),valid[0][1]);
  const samples=stat==='samples'?new Map(valid):null;
  const at=t=>t<result.start||t>result.end?null:samples?samples.get(t)??null:value;
  return {at,explain:()=>[{label:'Valid samples',value:valid.length},{label:'Unavailable values',value:rows.length-valid.length}],
    rows:samples?valid:[[result.start,value],[result.end,value]],unit:stat==='count'?'1':series.unit||'1'};
}
function liveReader(project,g,n,source,group,{library,astronomy,objects,cache}){
  const link=n.live;
  if(group){
    const expanded=aggregate({...g,objects},source.id,link.role,group.members,link.reduction,'@'+n.id);
    const bound=new Map(objects);
    for(const item of expanded.nodes)bound.set(item.id,{...item,type:operations[item.op].type});
    const e=createEvaluator({project,library,astronomy,objects:bound});
    const reader=engine=>({at:t=>engine.at(expanded.id,t),intervalSets:step=>engine.intervalSets(expanded.id,step),
      explain:t=>expanded.memberIds.map((id,i)=>({label:objects.get(group.members[i]).name,value:engine.at(id,t),unit:n.linkUnit}))});
    // Expand once. Rebind the geographic role per cell while retaining the
    // compiled expressions, trajectories and bounded satellite-state cache.
    let bind;
    return {...reader(e),forSite:location=>reader((bind??=e.siteFactory(expanded.id))(location))};
  }
  const study={...project,records:project.records.map(r=>objects.get('sat:'+r[0]).record),
    targets:project.targets.map((p,i)=>objects.get('point:'+(p.id??'target-'+i)).point)};
  const obtain=(key,f)=>{if(!cache.has(key))cache.set(key,f());return cache.get(key);};
  if(source.type==='report'){
    // Reproduce the authored time domain, including irregular instants
    // and interval filters. Column display units and palettes stay visual.
    const result=obtain('report:'+source.id,()=>{
      if(objects.definitions)study.coverageDefinitions=project.coverageDefinitions.map(d=>objects.definitions.get('coverage:'+d.id)??d);
      study.lab={...project.lab,nodes:project.lab.nodes.map(item=>{
        const node=objects.get(item.id);
        return node&&node!==g.objects.get(item.id)?{...item,params:node.params}:item;
      })};
      return g.newEngine(library,astronomy,0).run(study,{id:source.id});
    });
    return reportColumn(result,link.column,link.stat);
  }
  const parent=source.definition?source.id:'coverage:'+source.coverageId;
  const d=objects.definitions?.get(parent)??g.items.get(parent).definition;
  if(d.settings.sensorId||d.settings.assets)study.lab=coverageWithOverrides(study,objects).lab;
  const items=new Map(g.items);items.set(parent,{...items.get(parent),definition:d});
  const {start,end}=d.window??project;
  let read,detail,gap;
  function setup(){
    if(source.type==='grid'){
      const grid=spatialRun({project:study,graph:{...g,items,objects,unit:id=>componentUnit(id,objects)},item:source,library,astronomy,time:start,
        step:Math.round(source.stepSeconds*1000),request:{mode:'live',site:link.site},cached:obtain,stats:{}});
      detail=grid.explain;return grid.at;
    }
    const result=obtain('coverage:'+d.id,()=>computeCoverage({...coverageInputs(study,d),sensitivity:false},library));
    const sites=result.cells.length?result.cells:result.targets;
    const label=p=>p.label??p.latitude.toFixed(3)+'°, '+p.longitude.toFixed(3)+'°';
    if(source.figure){
      const [metric]=evaluateFigures(result,[source.figure]);
      if(source.figure.metric==='longestGapS'){
        const worst=sites.reduce((a,b)=>b.longestGapMs>a.longestGapMs?b:a);
        if(worst.longestGapMs>0){
          let left=start;
          for(const next of [...worst.intervals,{start:end}]){
            if(next.start-left===worst.longestGapMs){
              const names=key=>worst.contributors.filter(c=>c.intervals.some(w=>w[key]===(key==='end'?left:next.start)))
                .map(c=>result.satellites.find(s=>s.id===c.id)?.name).filter(Boolean);
              gap={label:'Longest gap at '+label(worst),start:left,end:next.start,
                before:names('end'),after:names('start'),missing:result.missingMs>0};
              break;
            }
            left=next.end;
          }
        }
      }
      detail=()=>[{label:'Valid area or locations',value:metric.validPct,unit:'%'},
        ...sites.slice(0,100).map(p=>({label:label(p),value:metric.bySite.get(p),unit:n.linkUnit}))];
      return ()=>metric.value;
    }
    detail=t=>{
      const active=rows=>rows.some(w=>w.start<=t&&w.end>t);
      const counts=new Map(result.satellites.map(s=>[s.id,0]));
      let visible=0;
      for(const p of sites){
        if(active(p.intervals))visible++;
        for(const c of p.contributors)if(active(c.intervals))counts.set(c.id,counts.get(c.id)+1);
      }
      return [{label:'Covered locations · '+sites.length+' total',value:visible},
        ...result.satellites.map(s=>({label:s.name+' · individual contacts',value:t<s.start||t>=s.end?null:counts.get(s.id)}))];
    };
    const rows=result.series;
    return t=>{
      let lo=0,hi=rows.length;
      while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].time<=t)lo=mid+1;else hi=mid;}
      return rows[lo-1]?.coveragePct??null;
    };
  }
  return {gap(){if(source.figure?.metric==='longestGapS')read??=setup();return gap;},explain(t){
    if(t<start||t>end)return [{label:'Outside coverage period',value:null}];
    read??=setup();return detail?.(t)??[];
  },at(t){
    if(t<start||t>end)return null;
    read??=setup();return read(t);
  }};
}
