import {aggregate,groupIssues} from './studio-spatial.mjs';
import {coverageGridCount,coverageMembers} from './definitions.mjs';
import {linkField,reportColumn} from './studio-links.mjs';
import {newId} from './scenario-contract.mjs';
import {makeNode} from './studio-script.mjs';
import {METRICS,STATISTICS,evaluateFigures,formatValue} from './figures.mjs';
const key=type=>type+'-'+newId().slice(0,12);
const pairs=nodes=>Object.fromEntries(nodes.map(n=>[n.id,n.name]));
const scalarModes={min:'Minimum',mean:'Mean',max:'Maximum',sum:'Sum'};
const eventModes={any:'Any asset',all:'All assets'};
const options=(control,values,preferred)=>{
  const prev=control.value||preferred;
  control.replaceChildren(...Object.entries(values).map(([id,label])=>new Option(label,id)));
  if(Object.hasOwn(values,prev))control.value=prev;
};
export function spatialEditor(ctx,definition,prior,group){
  const {el,input,select,btn,graph:g}=ctx;
  const w=ctx.windowFor('spatial',group?'Reduce over '+group.name:'Spatial figure · '+definition.name);
  w.propertyId=prior?.id;
  const host=w.body;
  const sources=[...g.objects.values()].filter(n=>n.op&&['scalar','condition','interval'].includes(n.type));
  const field=select(host,'Workbench source','component',pairs(sources),prior?.component??ctx.selected);
  const title=input(host,'Name','name',prior?.name??'','text',{maxLength:100});
  const site=select(host,'Replace this location at every point','pointId',{});
  const sat=select(host,group?'Replace this input for each member':'Bind this spacecraft to each asset','assetId',{});
  const scope=select(host,'1 · Across assets','assets',{});
  const time=select(host,'2 · Over time','stat',{});
  const space=select(host,'3 · Across locations','space',{...scalarModes,mean:'Area-weighted mean'});
  const step=input(host,'Time step · s','stepSeconds',prior?.stepSeconds??definition?.settings.stepSeconds??30,'number',{min:.1,max:86400});
  const membership=group&&select(host,'Membership','membership',{live:'Follow group changes',fixed:'Copy current members'},'live');
  const policy=!group&&select(host,'Constraints','constraints',{replace:'Replace · use Workbench source only',inherit:'Inherit coverage limits',extend:'Extend coverage limits with another condition'},prior?.constraints??'replace');
  const gate=!group&&select(host,'Additional condition','gate',pairs(sources.filter(n=>n.type!=='scalar')),prior?.gate);
  const help=el(host,'p');
  const estimate=el(host,'p','','sd-source');
  estimate.hidden=!definition?.settings.grid;
  const centers=definition?.settings.grid?coverageGridCount(definition.settings.grid):0;
  const spacecraft=centers?new Set(coverageMembers(ctx.project,definition).map(m=>m.recordId)).size:0;
  if(group)for(const c of [site,time,space,step])c.parentNode.hidden=true;
  const body=el(host,'div','','sd-actions');
  const run=btn(body,group?'Create calculation':'Apply & map',async()=>{
    const id=prior?.id??key('spatial'),lab=structuredClone(ctx.project.lab),name=title.value.trim();
    if(!name)throw new Error('Name this result.');
    if(group){
      if(membership.value==='live'){
        const node=linkField(id,name,{source:field.value,group:group.id,role:sat.value,reduction:scope.value},g.objects.get(field.value).type!=='scalar');
        lab.nodes.push(node);ctx.apply(lab,id);w.close();return ctx.manager('reports',{field:'component:'+id});
      }
      const result=aggregate(g,field.value,sat.value,group.members,scope.value,id,{save:true});
      const last=result.nodes.find(n=>n.id===result.id);
      if(!last)throw new Error('Select at least two distinct members.');
      last.name=name;
      for(const n of result.nodes)if(n!==last)n.provider=true;
      lab.nodes.push(...result.nodes);
      ctx.apply(lab,result.id);w.close();return ctx.manager('reports',{field:'component:'+result.id});
    }
    const grid={id,name,coverageId:definition.id,component:field.value,pointId:site.value,assetId:sat.value,
      constraints:policy.value,...(policy.value==='extend'?{gate:gate.value}:{}),
      assets:scope.value,stat:time.value,space:space.value,stepSeconds:step.valueAsNumber};
    lab.grids=lab.grids.filter(n=>n.id!==id);lab.grids.push(grid);
    ctx.apply(lab,id);w.close();return ctx.run({id});
  },'primary');
  btn(body,'Browse fields…',()=>ctx.manager('workbench'));
  function change(){
    const deps=[...g.walk(field.value)].map(k=>g.objects.get(k)).filter(Boolean);
    const satRefs=deps.filter(n=>group?(n.record||n.point)&&group.members.every(id=>g.objects.get(id)?.type===n.type):n.record);
    const points=deps.filter(n=>n.point);
    options(site,pairs(points),prior?.pointId);options(sat,pairs(satRefs),prior?.assetId);
    const event=g.objects.get(field.value)?.type!=='scalar';
    options(scope,{...(!group?{single:'Keep original bindings'}:{}),...(satRefs.length?event?eventModes:scalarModes:{})},prior?.assets??(event?'any':'max'));
    options(time,{instant:'Instantaneous at clock',...(event?{duration:'Duration',coverage:'Percent of time',longestGap:'Longest gap',count:'Event count'}:
      {min:'Minimum',mean:'Time-weighted mean',max:'Maximum'})},prior?.stat);
    scope.onchange=()=>sat.parentNode.hidden=!satRefs.length||scope.value==='single'&&policy.value==='replace';scope.onchange();
    const source=g.objects.get(field.value);
    if(!prior&&source)title.value=(source.name+' · '+(group??definition).name).slice(0,100);
    run.disabled=!source||(group?!satRefs.length:!points.length);
    function describe(){
      if(gate)gate.parentNode.hidden=policy.value!=='extend';
      scope.onchange();
      if(group&&source&&satRefs.length){
        const issues=groupIssues(g,field.value,sat.value,group.members);
        run.disabled=!!issues.length;
        if(issues.length){help.textContent=issues.join(' ');return;}
      }
      const s=definition?.settings;
      help.textContent=run.disabled?(group?'Select a field that references a member role.':'Choose a field that depends on a location. Build a station measurement or condition first.'):
        group?(membership.value==='live'?'Reevaluates the selected role for every current member when the group changes.':'Creates an independent calculation for the current members.'):
        policy.value==='replace'?'Uses the parent period, locations and assets. Only the Workbench source limits valid samples.':
        'Parent limits · '+s.mask+'° elevation · '+(s.assets?'Combined assets by '+s.countBy:s.sensorId?g.items.get(s.sensorId)?.name??'Mounted sensor':s.attitude+' '+s.halfCone+'°')+' · '+s.daylight+' ground light · '+s.lighting+' spacecraft light · '+s.requiredCount+' simultaneous.'+
        (policy.value==='extend'?' The selected gate must also hold for the same asset.':'')+' Inactive scalar samples are omitted.';
      if(centers){
        const {start,end}=definition.window??ctx.project;
        const frames=time.value==='instant'?1:Math.ceil((end-start)/1000/step.valueAsNumber)+1;
        const samples=frames*centers*(scope.value==='single'?1:spacecraft);
        estimate.textContent=Number.isFinite(samples)&&samples>0?
          centers.toLocaleString()+' centers · '+samples.toLocaleString()+' nominal field samples'+
          (samples>=5000000?' · Large run. Work is split into batches on this device.':'')+
          (policy.value!=='replace'?' Parent contact calculations add work.':''):'Check the sampling step.';
        estimate.className=samples>=5000000?'sd-warning':'sd-source';
      }
    }
    (membership||policy).onchange=describe;sat.onchange=describe;
    time.onchange=step.oninput=scope.oninput=describe;
    describe();
  }
  field.onchange=change;change();
}
export function figurePages(ctx,n,add,subject){
  const {select,input,el}=ctx;
  const f=n.figure;
  add('Metric',form=>{
    const metric=select(form,'Value','metric',Object.fromEntries(Object.entries(METRICS).map(([k,v])=>[k,v[0]])),f.metric);
    const expression=input(form,'Expression','expression',f.expression??'coveragePct','text',{required:false});
    const unit=input(form,'Custom unit','unit',f.unit,'text',{required:false});
    metric.onchange=()=>expression.parentNode.hidden=unit.parentNode.hidden=metric.value!=='custom';metric.onchange();
    el(form,'p',Object.entries(METRICS).slice(0,-1).map(([k,[label]])=>k+' · '+label).join('\n'));
    return p=>Object.assign(subject(p,n.id),{metric:metric.value,expression:expression.value,unit:unit.value});
  });
  add('Aggregation',form=>{
    const stat=select(form,'Across locations','statistic',STATISTICS,f.statistic);
    el(form,'p','Grid summaries weight each valid cell by area. Without a grid, each target has equal weight.');
    return p=>subject(p,n.id).statistic=stat.value;
  });
  add('Satisfaction',form=>{
    const relation=select(form,'Test','relation',{gte:'At least',lte:'At most'},f.relation);
    const limit=input(form,'Threshold · blank to disable','threshold',f.threshold??'','number',{required:false});
    el(form,'p','Unknown values do not count as satisfied. The denominator includes the full requested area.');
    return p=>Object.assign(subject(p,n.id),{threshold:limit.value?limit.valueAsNumber:null,relation:relation.value});
  });
  add('Graphics',form=>{
    const palette=select(form,'Map colors','palette',{auto:'Zero-based scale',fit:'Fit observed values',requirement:'Meets threshold'},f.palette);
    return p=>subject(p,n.id).palette=palette.value;
  });
}
export function liveField(ctx,n,site){
  const id=key('linked'),lab=structuredClone(ctx.project.lab);
  const name=(n.name+(site?' · '+(site.label??[site.latitude,site.longitude].join(', ')):'')).slice(0,89)+' · live';
  const link={source:n.id};
  if(site)link.site={id:site.id,latitude:site.latitude,longitude:site.longitude,heightKm:site.heightKm??0};
  lab.nodes.push(linkField(id,name,link));ctx.apply(lab,id);
  ctx.manager('reports',{field:'component:'+id});
}
export function reuseReport(ctx,report){
  const {el,btn,select,graph:g}=ctx;
  const w=ctx.windowFor('column','Reuse a report column');
  el(w.body,'h3',report.name);
  const column=select(w.body,'Source quantity','column',Object.fromEntries(report.channels.map(id=>{
    const n=g.objects.get(id);
    return [id,n.name+(n.type==='vector'?' · magnitude':n.type==='scalar'?'':' · 0 or 1')];
  })));
  const modes={samples:'Source samples only',mean:'Sample mean',min:'Minimum',max:'Maximum',count:'Valid count'};
  const stat=select(w.body,'Return','stat',modes);
  const info=el(w.body,'p');
  stat.onchange=()=>info.textContent=stat.value==='samples'?
    'Only exact timestamps in the report are valid. Use the same sample times for downstream plots.':
    'This is a constant for the report period. Each valid sample counts equally. Display filters and rounding are ignored.';
  stat.onchange();
  el(w.body,'p','Live fields follow changes to the report and its inputs. Frozen copies keep the current values. Both use the source units.','sd-source');
  const actions=el(w.body,'div','','sd-actions');
  const title=()=>modes[stat.value]+' · '+g.objects.get(column.value).name;
  btn(actions,'Link live',()=>{
    if(ctx.graph!==g)throw Error('The report changed. Reopen its columns.');
    const id=key('linked'),lab=structuredClone(ctx.project.lab);
    lab.nodes.push(linkField(id,title().slice(0,90)+' · live',{source:report.id,column:column.value,stat:stat.value}));
    ctx.apply(lab,id);w.close();ctx.manager('reports',{field:'component:'+id});
  },'primary');
  btn(actions,'Freeze copy',async()=>{
    w.notice.textContent='Evaluating the source report…';
    const raw=await ctx.compute({id:report.id});
    if(!w.body.isConnected)return;
    if(ctx.graph!==g)throw Error('The report changed. Reopen its columns.');
    const result=reportColumn(raw,column.value,stat.value);
    sampledField(ctx,title(),result.unit,result.rows,report.name,report.id,stat.value==='samples'?'exact':'hold');w.close();
  });
}
export function sampledField(ctx,name,unit,rows,source,sourceId,interpolation='exact'){
  const samples=rows.filter(([,v])=>typeof v==='boolean'||Number.isFinite(v));
  if(!samples.length)throw new Error('No valid samples at this location.');
  const id=key('samples'),lab=structuredClone(ctx.project.lab);
  const csv=samples.map(([t,v])=>new Date(t).toISOString()+','+(+v)).join('\n');
  const field=makeNode(id,'measurements',{name:(name.slice(0,88)+' · snapshot'),params:{unit:unit||'1',frame:'Earth fixed',source:(new Date().toISOString()+' · '+source).slice(0,256),interpolation,csv}});
  if(sourceId)field.sampleSource=sourceId;
  lab.nodes.push(field);ctx.apply(lab,id);
  ctx.manager('reports',{field:'component:'+id,instants:rows.map(([t])=>t)});
}

export function coverageFields(ctx,tree,info,actions,query){
  const {btn,el,project,graph:g}=ctx;
  for(const d of project.coverageDefinitions??[]){
    const area=!!d.settings.grid;
    const group=[{id:'coverage:'+d.id,name:area?'Instantaneous area covered':'Instantaneous target coverage'},...(g.users.get('coverage:'+d.id)??[]).map(id=>g.items.get(id)).filter(n=>n.figure||n.type==='grid')];
    const options=group.filter(n=>(d.name+' '+n.name).toLowerCase().includes(query));
    if(!options.length)continue;
    el(tree,'small',d.name,'st-type');
    for(const n of options){
      const b=btn(tree,n.name,()=>{
        for(const v of tree.querySelectorAll('button'))v.setAttribute('aria-pressed',String(v===b));
        info.replaceChildren();actions.replaceChildren();
        el(info,'small',d.name+' · Coverage','st-type');el(info,'h3',n.name);
        const isGrid=n.type==='grid',f=n.figure;
        el(info,'p',isGrid?'Asset '+n.assets+' → time '+n.stat+' → space '+n.space:
          f?METRICS[f.metric][0]+' · '+STATISTICS[f.statistic]+' · '+f.unit:
          area?'Percent of grid area covered at each contact boundary.':'Percent of targets covered at each contact boundary.');
        btn(actions,'Link live',()=>liveField(ctx,n));
        if(isGrid){
          btn(actions,'Map',()=>ctx.run({id:n.id}),'primary');
          btn(actions,'Use snapshot as field',async()=>{
            const p=ctx.project,t=ctx.time();
            const result=await ctx.compute({id:n.id,time:t});
            if(ctx.project!==p||!actions.isConnected)throw Error('Inputs changed. Reopen the spatial figure.');
            const instant=n.stat==='instant',value=result.reduced.value;
            const rows=instant?[[t,value]]:[[result.start,value],[result.end,value]];
            sampledField(ctx,n.name,result.unit,rows,d.name,n.id,instant?'exact':'hold');
          });
          el(info,'p',n.stat==='instant'?'A snapshot stores the spatial summary at the current clock instant. A live field follows the clock.':
            'A snapshot holds this period’s summary. A live field recomputes the summary when inputs change.');
          btn(actions,'Properties…',()=>ctx.properties(n.id));return;
        }
        const summary=el(info,'output','','sd-sample');
        const sample=async use=>{
          const p=ctx.project;
          summary.textContent='Computing coverage…';
          const result=await ctx.coverageData(d.id);
          if(!result||ctx.project!==p){summary.textContent='Inputs changed or calculation stopped.';return;}
          let rows,unit='%';
          if(f){
            const [aggregate]=evaluateFigures(result,[f]);
            summary.textContent=formatValue(aggregate.value,f.unit)+' · '+aggregate.validPct.toFixed(1)+'% valid';
            if(aggregate.satisfiedPct!=null)summary.textContent+=' · '+aggregate.satisfiedPct.toFixed(1)+'% satisfied';
            rows=[[result.start,aggregate.value],[result.end,aggregate.value]];unit=f.unit;
          }else{
            rows=result.series.map(s=>[s.time,s.coveragePct]);
            summary.textContent='Time mean · '+formatValue(result.meanCoveragePct,'%');
          }
          if(use)sampledField(ctx,d.name+' · '+n.name,unit,rows,d.name,n.id,'hold');
        };
        btn(actions,'Compute',()=>sample(false),'primary');
        btn(actions,'Use snapshot as field',()=>sample(true));
        btn(actions,f?'Map…':'Plot…',()=>ctx.ui.outputForm(f?'map':'curve',d.id,null,f?.id));
        btn(actions,'Table…',()=>ctx.ui.outputForm('table',d.id));
        if(f)btn(actions,'Properties…',()=>ctx.properties(n.id));
        el(info,'p','A snapshot preserves this run. '+(f?'An accumulated figure is constant over the analysis period.':'Event values are held until the next boundary.'));
      });
      b.dataset.field=n.id;
    }
  }
}
