import {catalogInputs} from './elements.mjs';

// Fields are compact strings (designator|launch date|status|site). Complete
// sparse SATCAT snapshots with GP data only for the same international ID.
function enrich(a,b){
  if(!a||!b||a===b)return a||b;
  if(b.endsWith('|||')&&!a.startsWith('|'))return a;
  const fields=a.split('|'),prior=b.split('|');
  if(fields[0]&&prior[0]&&fields[0]!==prior[0])return a;
  return fields.map((v,i)=>v||prior[i]).join('|');
}

export function catalogRecords(sources,labels,offline,version,seedIdentities) {
  const { elements, pushFallbacks } = catalogInputs(sources.full.elements, sources.active.elements, sources.push.elements);
  const fullDetails = new Map(sources.full.elements.map(record => [record[0], record]));
  const objects = Object.create(null);
  for (const record of elements) {
    const id = record[0];
    const full = fullDetails.get(id);
    const [owner, type, purposes, satcat] = labels.objects[id] ?? [];
    objects[id] = [owner || full?.[13] || '', type || full?.[12] || '', purposes ?? [], full?.[14] || ''];
    let info=enrich(satcat,sources.full.identities?.[id]);
    info=enrich(info,sources.active.identities?.[id]);
    if(seedIdentities!==sources.full.identities)info=enrich(info,seedIdentities?.[id]);
    if(info)objects[id].push(info);
    // Use private OMM metadata only if the worker accepts the pushed orbit.
    const pushed=pushFallbacks&&Object.hasOwn(pushFallbacks,id)&&sources.push.identities?.[id];
    if(pushed)objects[id][5]=enrich(pushed,info);
  }
  const metadata = Object.entries(sources).filter(([key, source]) => key !== 'push' || source.elements.length).map(([key, source]) => ({
    key, label: source.label, count: source.elements.length, publishedAt: source.publishedAt, error: source.error,
  }));
  return {elements,pushFallbacks,objects,owners:labels.owners,labelsDate:labels.generatedAt,sources:metadata,offline,version};
}
