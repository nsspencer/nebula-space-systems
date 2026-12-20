// Shared editor and script interpretation of authored access inputs. Window
// components evaluate relative seconds on the integer millisecond lattice.
export function accessSpec(project,graph,id){
  const n=graph.objects.get(id);
  if(!n?.relationship)return null;
  const get=suffix=>graph.objects.get(id+'-'+suffix)?.params;
  const span=get('period');
  return {id,name:n.name,...n.relationship,seconds:n.params.seconds,mask:get('limit')?.value??0,
    maxRangeKm:get('geometry')?.maxRangeKm??0,period:span?{
      start:project.start+Math.round(1000*span.startSeconds),
      end:project.start+Math.round(1000*span.endSeconds)}:null};
}

// Contact windows are half-open and rounded to integer UTC milliseconds.
// Inspect the adjacent millisecond OUTSIDE the pass as well as its first/last
// included millisecond. A clipped or unknown sample cannot prove a crossing.
// Each cursor moves forward through one ordered interval set across all passes.
function membership(rows){
  let index=0;
  return t=>{
    while(index<rows.length&&rows[index].end<=t)index++;
    return index<rows.length&&rows[index].start<=t;
  };
}

function constraintLabels(node,owner,evaluator,outside){
  const name=node.owner===owner?node.name.split(' · ').at(-1):node.name;
  if(node.op!=='access'||!node.params.maxRangeKm)return [name];
  // Access takes the minimum of range and geometric margins. Its default
  // title alone would misidentify a range cutoff as loss of line of sight.
  const terms=evaluator.explain(node.id,outside).filter(v=>v.value<0);
  return terms.map(v=>v.label.startsWith('Range remaining')?
    'Range limit ('+node.params.maxRangeKm+' km)':name);
}

export function accessBoundaries(run,item,graph,evaluator,step){
  if(!run.yes.length)return [];
  // A trial may temporarily exclude a gate without rewriting the saved spec.
  const used=graph.walk(item.id);
  const gates=item.relationship.gates.filter(id=>used.has(id)).map(id=>{
    const node=graph.items.get(id),sets=evaluator.intervalSets(id,step);
    return {node,known:membership(sets.known),yes:membership(sets.yes),
      period:node.owner===item.id&&node.op==='window'&&item.relationship.period};
  });
  const defined=membership(run.known);
  function source(t,edge){
    if(t===run[edge])return {kind:'scenario',label:'Scenario '+edge};
    const outside=edge==='start'?t-1:t,inside=edge==='start'?t:t-1;
    const missing=[],limits=[],uncertain=[];
    const valid=defined(outside);
    for(const {node,known,yes,period} of gates){
      if(!known(outside)){
        missing.push(node.id);
        continue;
      }
      if(yes(outside))continue;
      if(period)return {kind:'period',label:'Custom period '+edge,gateIds:[node.id]};
      if(node.type==='condition'&&
        (evaluator.at(node.id,outside)!==false||evaluator.at(node.id,inside)!==true)){
        uncertain.push(node.id);
        continue;
      }
      const labels=constraintLabels(node,item.id,evaluator,outside);
      if(!labels.length)uncertain.push(node.id);
      for(const label of labels)limits.push({id:node.id,label});
    }
    if(!valid||missing.length){
      const gap=edge==='start'?'Data resumes':'Data ends';
      if(!limits.length&&!uncertain.length)return {kind:'unavailable',label:gap,missing};
      return {kind:'unresolved',label:gap+' (coincident gate)',missing,limits,uncertain};
    }
    if(uncertain.length||!limits.length)return {kind:'unresolved',label:'Unresolved',limits,uncertain};
    return {kind:'constraint',label:limits.map(v=>v.label).join(', '),limits};
  }
  return run.yes.map(({start,end})=>({start:source(start,'start'),end:source(end,'end')}));
}
