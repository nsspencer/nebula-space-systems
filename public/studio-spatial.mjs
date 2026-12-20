import {coverageCellGrid,coverageInputs,coverageMembers} from './definitions.mjs';
import {computeCoverage,intersect,unionIntervals,qualifiedContacts,
  coveragePlan,coverageBatch,summarizeContacts} from './coverage.mjs';
import {createEvaluator,operations,validateComponent} from './components.mjs';
import {nativeParameters} from './studio-data.mjs';
import {markerInputs} from './workspace-view.mjs';
import {groupedVotes,groupedText} from './coverage-stages.mjs';

export const figureId=(d,f)=>'figure:'+d+':'+f;
const assert=(value,message)=>{if(!value)throw new Error(message);};
export function accessLimits(params,refs,limits={}){
  const inputs=[params,limits[refs.from]??{},limits[refs.to]??{}];
  const ranges=inputs.map(x=>x.maxRangeKm).filter(x=>x>0);
  return {...params,mask:Math.max(...inputs.map(x=>x.mask??0)),maxRangeKm:ranges.length?Math.min(...ranges):0};
}
export function validateSpatial(n,g){
  const event=g.objects.get(n.component).type!=='scalar';
  const deps=g.walk(n.component);
  assert(n.assets==='single'||deps.has(n.assetId),'The component must use the spacecraft being varied.');
  assert(n.assets==='single'||(event?['any','all']:['min','max','mean','sum']).includes(n.assets),
    'Use any or all for intervals. Use minimum, maximum, sum or mean for scalar fields.');
  assert(g.items.has('coverage:'+n.coverageId),'Missing coverage definition.');
  assert(['replace','inherit','extend'].includes(n.constraints??'replace'),'Choose a spatial constraint policy.');
  if(n.constraints==='extend')assert(['condition','interval'].includes(g.objects.get(n.gate)?.type),'Choose an extra interval or condition.');
  else assert(!n.gate,'Only Extend accepts an extra condition.');
  if(n.constraints&&n.constraints!=='replace'&&n.assets==='single'&&n.assetId){
    const coverage=g.items.get('coverage:'+n.coverageId);
    assert(deps.has(n.assetId)&&g.objects.get(n.assetId)?.record&&coverage.members.some(m=>m.recordId===n.assetId.slice(4)),
      'The bound spacecraft must belong to the parent coverage assets.');
  }
}

// A type match alone is insufficient. A second spacecraft may be a TLE
// without force inputs, have a different Cartesian frame or lack a segment.
// Check direct bindings once before expanding time histories or grid sites.
export function groupIssues(g,source,role,members){
  const original=g.objects.get(role),deps=g.walk(source);
  if(!original||!deps.has(role))return ['Choose an input used by this field.'];
  const affected=[];
  for(const id of deps){
    const n=g.objects.get(id);
    if(!n?.op)continue;
    if(n.live&&g.walk(id).has(role)&&members.some(member=>member!==role))
      return ['Bind the underlying calculation of '+n.name+' before reducing a linked result.'];
    if(Object.values(n.refs).includes(role))affected.push(n);
  }
  const base=affected.some(n=>n.op==='property')?nativeParameters(original):null,issues=[];
  for(const id of members){
    if(id===role)continue;
    const member=g.objects.get(id);
    if(!member||member.type!==original.type){issues.push((member?.name??id)+' needs to be a '+original.type+'.');continue;}
    const fields=base&&nativeParameters(member);
    const substituted={get:key=>key===role?member:g.objects.get(key)};
    try{
      for(const n of affected){
        if(n.op==='property'){
          const before=base.find(f=>f.key===n.params.key),after=fields.find(f=>f.key===n.params.key);
          if(!after)throw Error('Missing '+(before?.title??n.params.key)+'.');
          if(before&&(before.unit!==after.unit||before.frame!==after.frame))
            throw Error(before.title+' requires '+before.frame+' and '+before.unit+'.');
        }else if(operations[n.op].group==='Mission sequence'&&!member.record?.[16]?.sequence)
          throw Error(n.name+' needs a mission sequence.');
        else validateComponent(n,substituted);
      }
    }catch(error){issues.push(member.name+' · '+error.message);}
  }
  return issues;
}

// Evaluate a Workbench quantity as a member-specific visual property. Use
// the actual endpoint ID, so access masks, state bounds and local frames
// follow the member. Keep authored nodes, fixed endpoints and reports intact.
export function memberSampler(g,base,{intervalBytes=4*1024*1024}={}){
  const inputs=new Map(),recent=new Map(),authored=new Map();
  // Retain small solved interval sets separately from full evaluators. A
  // camera turn through a group should not re-solve every min-duration gate
  // just because the next viewer has displaced its recent state history.
  const intervals=new Map();
  let retained=0;
  function intervalCache(prefix){
    return {
      get(name){
        const key=prefix+name,item=intervals.get(key);
        if(!item)return;
        intervals.delete(key);intervals.set(key,item);
        return item.result;
      },
      set(name,result){
        const key=prefix+name;
        const cost=384+2*key.length+112*(result.known.length+result.yes.length);
        if(cost>intervalBytes)return;
        while(retained+cost>intervalBytes){
          const first=intervals.keys().next().value;
          retained-=intervals.get(first).cost;intervals.delete(first);
        }
        intervals.set(key,{cost,result});retained+=cost;
      }
    };
  }
  for(const node of g.lab.nodes)if(node.inheritConstraints)authored.set(node.id,node.params);
  function specialize(replacements,key){
    const fields=new Map();
    function property(id,k){
      if(!fields.has(id))fields.set(id,nativeParameters(g.objects.get(id)));
      return fields.get(id).find(f=>f.key===k);
    }
    function get(id){
      const node=g.objects.get(id);
      if(!node?.refs||node.live||node.specialist||node.sampleSource||node.linkReader||
          !Object.values(node.refs).some(ref=>replacements.has(ref)))return node;
      const refs={...node.refs};
      for(const key of Object.keys(refs))refs[key]=replacements.get(refs[key])??refs[key];
      const resolved={...node,refs};
      if(node.op==='property'){
        for(const from of Object.values(node.refs))if(replacements.has(from)){
          const a=property(from,node.params.key),b=property(replacements.get(from),node.params.key);
          if(!a||!b||a.unit!==b.unit||a.frame!==b.frame)throw Error('Incompatible member property.');
        }
      }
      if(node.op==='access'){
        if(node.inheritConstraints)resolved.params=accessLimits(authored.get(id)??{},refs,g.endpointLimits);
        if(node.limitOwner){
          resolved.limitOwner=replacements.get(node.limitOwner)??node.limitOwner;
          const limits=g.endpointLimits?.[resolved.limitOwner];
          resolved.params={mask:limits?.mask??0,maxRangeKm:limits?.maxRangeKm??0};
        }
      }
      return resolved;
    }
    return base.withMember({get,sets:intervalCache(key)});
  }
  let last;
  function resolve(id,role,member){
    if(!role||role===member)return base;
    if(last&&last.id===id&&last.role===role&&last.member===member)return last.reader;
    if(!inputs.has(id))inputs.set(id,markerInputs(g.objects,id));
    const relevant=inputs.get(id),pairs=[];
    // A driver and its gate may have different dependencies. Apply only
    // the referenced roles in this branch and share identical readers.
    for(const [from,to] of typeof role==='string'?[[role,'@member']]:Object.entries(role)){
      if(!relevant.has(from))continue;
      const destination=to==='@member'?member:to;
      if(from===destination)continue;
      if(relevant.get(from).type!==g.objects.get(destination)?.type)return null;
      pairs.push([from,destination]);
    }
    if(!pairs.length)return base;
    // This is a working set, never a fleet-sized array of timelines.
    const key=JSON.stringify(pairs.sort(([a],[b])=>a<b?-1:a>b?1:0));
    let reader=recent.get(key);
    if(reader)recent.delete(key);
    else{
      if(recent.size>=8)recent.delete(recent.keys().next().value);
      reader=specialize(new Map(pairs),key);
    }
    recent.set(key,reader);
    last={id,role,member,reader};
    return reader;
  }
  const sample=(id,time,role,member)=>resolve(id,role,member)?.at(id,time)??null;
  sample.intervalSets=(id,step,role,member)=>resolve(id,role,member)?.intervalSets(id,step);
  return sample;
}

// Substitute only the selected role. Other objects in a calculation (for
// example a relay) remain fixed. Build a balanced tree for large groups.
export function aggregate(g,source,role,members,reduction,prefix,{save=false}={}){
  assert(members.length>0,'The selected group has no compatible members.');
  const nodes=[],deps=g.walk(source);
  assert(deps.has(role),'Select a source that uses the role being varied.');
  const problems=groupIssues(g,source,role,members);
  if(problems.length)throw Error(problems.join(' '));
  let index=0;
  const add=(op,refs,params={},name=operations[op].label)=>{
    const id=prefix+'-'+(++index);
    nodes.push({id,name:name.slice(0,100),op,refs,params});return id;
  };
  let ids=members.map(member=>{
    assert(g.objects.get(member)?.type===g.objects.get(role)?.type,'Members must match the selected role.');
    if(member===role)return source;
    const bound=new Map([[role,member]]);
    function copy(id){
      if(bound.has(id))return bound.get(id);
      const n=g.objects.get(id);
      if(!n?.op||!g.walk(id).has(role))return id;
      const refs=Object.fromEntries(Object.entries(n.refs).map(([k,id])=>[k,copy(id)]));
      let params=n.params;
      const inherit=n.op==='access'&&n.inheritConstraints;
      if(inherit){
        const authored=g.lab?.nodes.find(item=>item.id===id)?.params??params;
        params=save?authored:accessLimits(authored,refs,g.endpointLimits);
      }
      const out=add(n.op,refs,structuredClone(params),g.objects.get(member).name+' · '+n.name);
      if(n.external)nodes.at(-1).external=structuredClone(n.external);
      if(n.op==='rfAntenna')nodes.at(-1).antenna=structuredClone(n.antenna);
      if(n.hardware)nodes.at(-1).hardware=structuredClone(n.hardware);
      if(n.op==='downlinkValue')nodes.at(-1).quantity=n.quantity;
      if(n.op==='downlinkRate'){
        const p=nodes.at(-1).downlink=structuredClone(n.downlink);
        for(const k of ['txAntenna','rxAntenna','rfSignal','rfChannel','rfEnvironment'])if(refs[k])p[k+'Id']=refs[k];
      }
      if(inherit)nodes.at(-1).inheritConstraints=true;
      if(n.limitOwner)nodes.at(-1).limitOwner=n.limitOwner===role?member:n.limitOwner;
      bound.set(id,out);return out;
    }
    return copy(source);
  });
  const memberIds=ids.slice();
  while(ids.length>1){
    const next=[];
    for(let i=0;i<ids.length;i+=2){
      const a=ids[i],b=ids[i+1];
      next.push(!b?a:reduction==='any'?add('or',{a,b}):reduction==='all'?add('and',{a,b}):
        add('arithmetic',{a,b},{operator:['min','max'].includes(reduction)?reduction:'add'}));
    }
    ids=next;
  }
  let id=ids[0];
  if(reduction==='mean')id=add('arithmetic',{a:id,b:add('constant',{},{value:members.length,unit:'1'})},{operator:'divide'});
  return {nodes,id,memberIds};
}
export function reduceSpace(sites,mode,values){
  let weight=0,value=null,count=0;
  for(let i=0;i<sites.length;i++){
    const v=values?(values[i]==null?null:+values[i]):sites[i].value;
    if(!Number.isFinite(v))continue;
    const w=mode==='mean'?(sites.areaAt?sites.areaAt(i):sites[i].areaKm2)||1:1;
    weight+=w;count++;
    value=mode==='min'?Math.min(value??Infinity,v):mode==='max'?Math.max(value??-Infinity,v):(value??0)+w*v;
  }
  return {value:weight&&mode==='mean'?value/weight:value,count,total:sites.length};
}
// Keep only final Boolean windows for a running timeline. An event map
// never needs the data for individual sensors again once the vote is done.
const inside=(a,t)=>a.some(r=>t>=r.start&&t<r.end);
const windowValue=(spans,t)=>spans.map(s=>s?+inside(s,t):null);
const eventReader=spans=>t=>windowValue(spans,t);
const spanCount=spans=>spans.reduce((n,s)=>n+1+(s?.length??0),0);
// Evaluate a gate on each asset before applying the simultaneous-count
// threshold. A visible A cannot qualify an unrelated measurement from B.
function restricted(project,g,n,library,astronomy,sites,members,rows,start,end,step,event,settings,probes=[]){
  const domain=[{start,end}],all=n.assets==='all',single=n.assets==='single';
  const required=settings.requiredCount??1,fleet=!single&&settings.assets;
  const roles=single?[n.assetId||null]:members;
  const threshold=all?Math.max(required,members.length):single?1:required;
  const length=rows=>rows.reduce((s,r)=>s+r.end-r.start,0);
  function probe(role,index){
    const objects=new Map(g.objects);
    function bind(id){
      if(!role||single||!g.walk(id).has(n.assetId))return id;
      // Bind one role. The cross-role reduction runs after gating, and a
      // scalar mean must never turn a Boolean Extend gate into arithmetic.
      const v=aggregate(g,id,n.assetId,[role],'single','@gate'+index+'-'+id);
      for(const m of v.nodes)objects.set(m.id,{...m,type:operations[m.op].type});
      return v.id;
    }
    const id=bind(n.component),extra=n.gate&&bind(n.gate);
    const e=createEvaluator({project,objects,library,astronomy});
    return {id,extra,e};
  }
  const children=roles.map((role,index)=>{
    const {id,extra,e}=probes[index]??=probe(role,index);
    const sets=k=>e.siteSets(k,n.pointId,sites,step/1000);
    const masks=extra&&sets(extra),fields=event&&sets(id);
    const windows=rows.map((row,i)=>{
      const leg=role?row.contributors.find(c=>'sat:'+c.id===role)?.intervals??[]:row.intervals;
      let valid=single?intersect(leg,row.intervals):leg;
      for(const s of [masks?.[i],fields?.[i]])if(s){
        if(length(intersect(valid,s.known))<length(valid))return null;
        valid=intersect(valid,s.yes);
      }
      return valid;
    });
    return {windows,at:t=>e.grid(id,n.pointId,sites,t)};
  });
  const roleIndex=new Map(roles.map((role,i)=>[role,i]));
  const spans=sites.map((_,i)=>{
    const a=children.map(c=>c.windows[i]);
    if(a.includes(null))return null;
    if(!fleet)return unionIntervals(a.flat(),threshold);
    // Bind the spatial field to each spacecraft, then mask each of its
    // cameras before reapplying the parent's voting and required rules.
    const contacts=rows[i].assetContacts.map(r=>({...r,intervals:intersect(r.intervals,a[roleIndex.get('sat:'+r.id)])}));
    const eligible=qualifiedContacts(contacts,settings);
    return all?intersect(eligible,unionIntervals(a.flat(),members.length)):eligible;
  });
  function at(t){
    if(event)return windowValue(spans,t);
    const values=children.map(c=>c.at(t));
    return spans.map((s,i)=>{
      if(!s||!inside(s,t))return null;
      const valid=values.map((v,k)=>inside(children[k].windows[i],t)?v[i]:null).filter(Number.isFinite);
      if(fleet){
        const passing=rows[i].assetContacts.filter(c=>inside(c.intervals,t)&&
          Number.isFinite(values[roleIndex.get('sat:'+c.id)][i])&&inside(children[roleIndex.get('sat:'+c.id)].windows[i],t));
        if(new Set(passing.map(c=>c.key)).size<required||
          settings.sensor.requirements.some(r=>!passing.some(c=>r.ids.includes(c.assetId))))return null;
      }else if(valid.length<threshold)return null;
      if(n.assets==='min'||n.assets==='max')return Math[n.assets](...valid);
      return valid.reduce((a,b)=>a+b,0)/(n.assets==='mean'?valid.length:1);
    });
  }
  function accumulated(){
    if(event)return spans.map(s=>{
      if(!s)return null;
      if(n.stat==='coverage')return length(s)*100/length(domain);
      if(n.stat==='duration')return length(s)/1000;
      if(n.stat==='count')return s.length;
      let prev=start,gap=0;
      for(const r of s){gap=Math.max(gap,r.start-prev);prev=r.end;}
      return Math.max(gap,end-prev)/1000;
    });
    const out=sites.map(()=>null),weights=sites.map(()=>0);
    for(let t=start;t<end;t+=step){
      const dt=Math.min(step,end-t);
      at(t+Math.floor(dt/2)).forEach((v,i)=>{
        if(!Number.isFinite(v))return;
        out[i]=n.stat==='mean'?(out[i]??0)+dt*v:Math[n.stat](out[i]??v,v);
        weights[i]+=dt;
      });
    }
    return out.map((x,i)=>n.stat==='mean'&&weights[i]?x/weights[i]:x);
  }
  function retain(){
    let cost=spanCount(spans);
    if(event)return {cost,at:eventReader(spans)};
    // Include role windows and contacts in the scalar reader's allowance.
    for(const child of children)cost+=spanCount(child.windows);
    for(const row of rows){
      cost+=1+row.intervals.length;
      for(const leg of row.contributors)cost+=1+leg.intervals.length;
      for(const leg of row.assetContacts??[])cost+=1+leg.intervals.length;
    }
    return {cost,at};
  }
  return {at,accumulated,retain};
}

// Keep only the inputs used to gate this spatial field. In particular, a
// 65k-cell parent need not materialize all reports, sensitivity cases or
// downlink ledgers just to evaluate a gated field on a tile.
function parentTiles(data,library,cached,stats){
  const input={...data,targets:[],sensitivity:false};
  const job=coveragePlan(input,library).next().value;
  const {settings,orbits,start,end}=job;
  const batch=coverageBatch(orbits,settings,library);
  const key=cached&&'spatial-access:'+JSON.stringify(input);
  function rows(first,sites){
    const solve=()=>batch(sites).map((contacts,i)=>{
      const site=sites[i];
      const result=summarizeContacts(site,contacts,start,end,settings);
      return {intervals:result.intervals,contributors:result.contributors,
        ...(settings.assets&&{assetContacts:result.assetContacts.map(({id,key,assetId,intervals})=>({id,key,assetId,intervals}))})};
    });
    return cached?cached(key+':'+first+':'+sites.length,solve,stats):solve();
  }
  return {settings,rows};
}

// Grid centers are ordered by latitude, then longitude, even for polygons
// crossing the date line. Resolve a linked point without expanding the map.
function centerIndex(cells,site){
  if(site.id||(site.heightKm??0)!==0)return -1;
  let lo=0,hi=cells.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1,p=cells.at(mid);
    if(p.latitude===site.latitude&&p.longitude===site.longitude)return mid;
    if(p.latitude<site.latitude||p.latitude===site.latitude&&p.longitude<site.longitude)lo=mid+1;
    else hi=mid;
  }
  return -1;
}
export function spatialRun({project,graph:g,item:n,library,astronomy,time,step,request,cached,stats={}}){
  const d=g.items.get('coverage:'+n.coverageId).definition;
  const {start,end}=d.window??project;
  let inputs;
  const parent=()=>inputs??=coverageInputs(project,d);
  const grid=d.settings.grid?.regionId?parent().grid:d.settings.grid;
  const cells=grid?coverageCellGrid(grid):[];
  assert(!grid||cells.length,'No grid centers are inside the polygon. Use finer spacing or a larger region.');
  const locations=cells.length?cells:project.targets.filter(p=>!d.targetIds||d.targetIds.includes(p.id));
  const index=!request.site?request.index:cells.length?centerIndex(cells,request.site):
    locations.findIndex(p=>request.site.id?p.id===request.site.id:
      p.latitude===request.site.latitude&&p.longitude===request.site.longitude&&(p.heightKm??0)===(request.site.heightKm??0));
  const point=request.mode==='history'||!!request.site;
  const sites=point?(Number.isInteger(index)&&index>=0&&index<locations.length?[locations.at(index)]:[]):locations;
  assert(sites.length,'Choose locations or a grid on the parent definition.');
  const members=[...new Set(coverageMembers(project,d).map(m=>'sat:'+m.recordId))];
  const event=g.objects.get(n.component).type!=='scalar';
  let id=n.component;
  const objects=new Map(g.objects);
  if(n.assets!=='single'){
    const combined=aggregate(g,id,n.assetId,members,n.assets,'@spatial');
    id=combined.id;
    for(const m of combined.nodes)objects.set(m.id,{...m,type:operations[m.op].type});
  }
  const evaluate=createEvaluator({project,objects,library,astronomy});
  const instant=n.stat==='instant',frames=Math.ceil((end-start)/step)+1;
  const assets=n.assets==='single'?1:members.length;
  const unit=({coverage:'%',longestGap:'s',duration:'s',count:'events'})[n.stat]??(event?'1':g.unit(n.component));
  const policy=n.constraints??'replace';
  const live=request.mode==='live';
  const tiled=cells.length>1&&!point;
  const repeated=tiled&&(request.mode==='session'||live&&instant);
  let size=sites.length;
  if(tiled){
    const whole=Math.ceil((project.end-project.start)/step);
    const gated=policy!=='replace';
    const samples=event&&(!instant||gated)?whole:instant?1:frames;
    const field=evaluate.siteBudget(gated?n.component:id,samples,event&&(!instant||gated));
    const gate=n.gate?evaluate.siteBudget(n.gate,whole,true):0;
    const cost=Math.max(assets*samples,gated?assets*(field+gate):field);
    size=Math.max(1,Math.min(512,Math.floor(2000000/cost),Math.floor(16384/assets)));
  }
  let method,tiles;
  if(policy!=='replace'&&!tiled){
    const data=parent();
    if(cells.length>1){
      tiles=parentTiles(data,library,cached,stats);
      method=restricted(project,g,n,library,astronomy,sites,members,tiles.rows(index,sites),start,end,step,event,tiles.settings);
    }else{
      const base=cached('access:'+JSON.stringify(data),()=>computeCoverage({...data,sensitivity:false},library),stats);
      const rows=cells.length?base.cells:base.targets;
      method=restricted(project,g,n,library,astronomy,sites,members,point?[rows[index]]:rows,start,end,step,event,base.settings);
    }
  }
  const probes=[],readers=new Map();
  // Pin the first tiles that fit. Cycling through a map larger than an
  // ordinary LRU on every frame would evict everything before it gets used.
  let room=300000;
  function sample(chunk,rule,t){
    if(t!==undefined)return rule?rule.at(t):evaluate.grid(id,n.pointId,chunk,t);
    return rule?rule.accumulated():evaluate.spatial(id,n.pointId,chunk,start,end,step/1000,n.stat);
  }
  function at(t){
    if(!tiled)return sample(sites,method,t);
    // Defer setup until after a field cache miss. Live links have an
    // unbounded per-evaluator map, so skip storing all parent contacts there.
    if(policy!=='replace')tiles??=parentTiles(parent(),library,repeated||live?null:cached,stats);
    const values=[];
    for(let first=0;first<sites.length;first+=size){
      const chunk=sites.slice(first,first+size);
      let rule=readers.get(first);
      if(!rule&&tiles){
        rule=restricted(project,g,n,library,astronomy,chunk,members,tiles.rows(first,chunk),
          start,end,step,event,tiles.settings,probes);
        if(repeated&&room>=chunk.length){
          const read=rule.retain();
          if(read.cost<=room){room-=read.cost;readers.set(first,read);}
        }
      }
      values.push(...sample(chunk,rule,t));
      stats.tiles=(stats.tiles??0)+1;
    }
    return values;
  }
  if(request.mode==='session')return t=>{
    if(!Number.isSafeInteger(t)||t<project.start||t>project.end)throw Error('Time outside the scenario.');
    if(t<start||t>end)return new Float64Array(sites.length).fill(NaN);
    return Float64Array.from(at(t),value=>value??NaN);
  };
  const accumulated=()=>at();
  function calculationBasis(points){
    const iso=t=>new Date(t).toISOString(),mean=n.space==='mean';
    const population=cells.length?points.length+' cells · '+Number(points.reduce((s,p)=>s+p.areaKm2,0).toFixed(5))+
      ' km² · '+(mean?'Full cell area weights':'One value per cell')+' · Named targets excluded':
      points.length+' named targets · Equal weights';
    const timing=instant?'Instantaneous field':(step/1000)+' s '+(event?'event search':'midpoint samples');
    const missing=instant?'Missing values are omitted':
      event?'Unknown component or gate during eligible time invalidates that location. Event fractions use the full window':
        'Missing samples are skipped. Means weight valid durations';
    let constraints='Replace · Parent vote and access constraints ignored';
    if(policy!=='replace'){
      const settings=parent(),groups=settings.sensor?.requirements??[];
      constraints=(policy==='extend'?'Extend · '+(g.objects.get(n.gate).name??n.gate):'Inherit')+
        ' · Qualified opportunity · ≥'+settings.requiredCount+' simultaneous distinct '+
        (settings.countBy==='sensor'?'sensors':'spacecraft')+
        (groups.length?' and one from each of '+groups.map(r=>r.name??r.ids.join('/')).join(' + '):'')+
        groupedText(groupedVotes(settings))+
        (cells.length>1&&settings.grid.mode!=='refined'?' · '+settings.stepSeconds+' s parent grid samples':' · Refined parent events')+
        ' · Missing parent orbits cast no votes';
    }
    const role=n.assets==='single'?(g.objects.get(n.assetId)?.name??'fixed inputs'):members.length+' spacecraft';
    return d.name+' · '+population+' · '+iso(start)+' to '+iso(end)+' · '+timing+'. '+constraints+
      '. '+(g.objects.get(n.component).name??n.component)+' · '+n.assets+' ('+role+') → '+n.stat+' → '+n.space+
      '. '+missing+'. Only finite locations enter the spatial statistic. No separate figure threshold.';
  }
  if(live){
    const explain=values=>{
      // Only the first hundred contributors are displayed. Sort their
      // indices incrementally and allocate labels for those entries alone.
      let valid=0;
      const top=[],direction=n.space==='min'?1:-1;
      const before=(v,w)=>v!=null&&(w==null||direction*(v-w)<0);
      for(let i=0;i<values.length;i++){
        const v=values[i];
        if(v!=null)valid++;
        if(top.length===100&&!before(v,values[top[99]]))continue;
        let lo=0,hi=top.length;
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(before(v,values[top[mid]]))hi=mid;else lo=mid+1;
        }
        top.splice(lo,0,i);
        if(top.length>100)top.pop();
      }
      const entries=top.map(i=>{
        const p=sites.at(i);
        return {value:values[i],unit:point?(event?'1':g.unit(n.component)):unit,
          label:p.label??p.latitude.toFixed(3)+'°, '+p.longitude.toFixed(3)+'°'};
      });
      return [{label:'Valid locations · '+sites.length+' total',value:valid},...entries];
    };
    if(point)return {at:t=>{const v=at(t)[0];return v==null?null:+v;},explain:t=>explain(at(t))};
    const reduce=values=>reduceSpace(sites,n.space,values).value;
    if(instant)return {at:t=>reduce(at(t)),explain:t=>explain(at(t))};
    const values=accumulated(),value=reduce(values);return {at:()=>value,explain:()=>explain(values)};
  }
  if(request.mode==='history'){
    const site=sites[0];
    assert(site,'Select a location for point history.');
    const history=method?Array.from({length:frames},(_,j)=>{const t=Math.min(end,start+j*step);return [t,at(t)[0]];}):
      evaluate.histories(id,n.pointId,[site],start,end,step)[0];
    return {kind:'history',history,unit:event?'1':g.unit(n.component),site,
      coverageBasis:'Point samples every '+step/1000+' s before reduction. '+calculationBasis(sites)};
  }
  const key=JSON.stringify([g.signature(n.component,0),policy,n.gate?g.signature(n.gate,0):null,policy==='replace'?null:g.signature('coverage:'+n.coverageId,0),start,end,point?sites:grid??sites,n.pointId,n.assets,n.assetId,n.stat,instant?time:step,
    n.assets==='single'?[]:members.map(k=>g.items.get(k).record)]);
  const values=cached(key,()=>instant?(time<start||time>end?sites.map(()=>null):at(time)):accumulated(),stats);
  const points=sites.map((p,i)=>{
    // A generated cell is already a new object. Named targets are shared.
    const site=cells.length?p:{...p,heightKm:p.heightKm??0};
    site.value=values[i]==null?null:+values[i];
    return site;
  });
  return {kind:'grid',id:n.id,start,end,time,unit,stats,sites:points,reduced:reduceSpace(points,n.space),targetOnly:!cells.length,
    coverageBasis:calculationBasis(points)};
}
