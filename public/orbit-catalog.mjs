import { matchesQuery } from './display.mjs';
import { prepareCatalog, stateAt } from './astro.mjs';
import { hasEarthOrientation, temeToEarthFixed } from './forces.mjs';
import {noradKey,catalogFilter} from './workspace-view.mjs';

// A recording, including its preparation and final frame, uses one catalog.
// Coalesce server notifications while busy. A failed or canceled job also
// releases the queue. Never keep a second catalog or a recording-sized list.
export function catalogGate(update,report=()=>{}){
  let locks=0,requested=null,running=null,failed=null;
  function drain(){
    if(locks||running||requested===null)return;
    const version=requested;requested=null;
    running=Promise.resolve().then(()=>update(version)).then(()=>{failed=null;},e=>{
      failed=version;report(e);
    }).finally(()=>{
      running=null;drain();
    });
  }
  return {
    offer(version){
      if(!Number.isFinite(version))return;
      requested=Math.max(requested??version,version);drain();
    },
    async hold(task){
      locks++;
      try{if(running)await running;return await task();}
      finally{locks--;drain();}
    },
    get deferred(){return requested!==null;},
    get busy(){return locks>0;},
    async retry(){
      if(locks)throw Error('Wait for the export to finish.');
      if(failed!==null&&!running)this.offer(failed);
      await this.idle();
    },
    async idle(){while(running)await running;}
  };
}

// One worker turn resolves every filter against the same Live revision.
// Normalize IDs and order once, independent of the feed's insertion order.
export function matchFleets(catalog,queries,version){
  if(!catalog.size)throw Error('Live catalog unavailable. Retaining saved membership.');
  const seen=new Map();
  const sets=queries.map(q=>{
    const spec=catalogFilter(q),key=JSON.stringify(spec);
    if(!seen.has(key)){
      const ids=catalogPage(catalog,{...spec,idsOnly:true});
      seen.set(key,ids.sort((a,b)=>Number(a)-Number(b)));
    }
    return seen.get(key);
  });
  return {sets,version};
}
export function membershipChange(before,after){
  const old=new Set(before),next=new Set(after);
  return {added:after.filter(id=>!old.has(id)),removed:before.filter(id=>!next.has(id))};
}

// One active projection per tracker. Recheck the prospective membership
// when the catalog changes, a preset replaces the list or the viewer switches.
export function fleetTracker(query,commit,gate){
  let token=0,key='',groups=[],scope='',watch=()=>{},task=Promise.resolve();
  let state={pending:false,error:'',changes:[],version:null},sourceError='';
  const status=()=>({...state,error:state.error||sourceError,automatic:groups.length});
  const notify=()=>watch(status());
  const signature=(view,items)=>items.length?JSON.stringify([view,items.map(g=>[g.name,g.match,g.members])]):'';
  function sync(display,view,force=false){
    const items=display?.fleets?.filter(g=>g.match)??[],next=signature(view,items);
    if(!force&&key===next)return task;
    const current=++token;
    key=next;groups=items;scope=view;
    state={pending:!!items.length,error:'',changes:[],version:null};
    if(!items.length){task=Promise.resolve();notify();return task;}
    task=(async()=>{
      try{
        const {sets,version}=await query(items.map(g=>g.match));
        if(current!==token)return;
        if(sets.length!==items.length||sets.some(ids=>!Array.isArray(ids)||ids.some(id=>!noradKey('norad:'+id))))
          throw Error('Invalid catalog search result.');
        const changes=items.map(({name,members},i)=>({name,total:sets[i].length,...membershipChange(members,sets[i])}));
        const replacements=items.map((g,i)=>({...g,members:sets[i]}));
        const changed=changes.some(c=>c.added.length||c.removed.length);
        if(changed||force){
          // A reentrant settings save must see the resolved signature.
          key=signature(view,replacements);
          commit(new Map(replacements.map(g=>[g.name,g])),view,force);
          if(current!==token)return;
          groups=replacements;
        }
        state={pending:false,version,changes,error:''};
      }catch(e){
        if(current!==token)return;
        key=next;
        state={...state,pending:false,error:e.message||'Catalog group lookup failed.'};
      }
      notify();
    })();
    notify();return task;
  }
  async function ready(){
    const current=token;
    await task;
    if(token!==current)throw Error('Group definitions changed. Retry with the current groups.');
    if(groups.length&&state.error)throw Error(state.error);
    return status();
  }
  return {sync,status,ready,watch(fn){watch=fn;notify();},
    source(error=''){sourceError=error;notify();},
    async refresh(){
      if(gate?.busy)throw Error('Wait for the export to finish.');
      if(sourceError&&gate){
        await gate.retry();
        if(sourceError)throw Error(sourceError);
      }else await sync({fleets:groups},scope,true);
      return ready();
    },
    async preview(match){
      const spec=catalogFilter(match);
      const {sets:[members],version}=await query([spec]);
      return {match:spec,members,version};
    }
  };
}

// One active pin set per viewer. Reuse rows across style edits and discard
// outdated worker responses on catalog refresh, projection or source changes.
export function catalogPins(read,onChange=()=>{}){
  let generation=0,signature='',display,task=Promise.resolve(),notify=()=>{};
  let invalidate=()=>{},inFlight;
  let rows=new Map(),project,ids=[],error='',pending=false,processed=0,missing=[];
  function status(){
    return {total:ids.length,loaded:pending?processed-missing.length:rows.size,processed,pending,missing:missing.slice(),error};
  }
  function signal(){notify(status());onChange();}
  function sync(settings,refresh=false){
    display=settings;
    const wanted=new Set(),groups=new Map();
    const add=key=>{if(noradKey(key))wanted.add(key.slice(6));};
    if(settings?.textVisible!==false)for(const b of settings?.blocks??[])if(b.visible){
      add(b.subject);add(b.panel?.object);
      for(const row of b.panel?.series??[])add(row.subject);
    }
    for(const spec of settings?.geometry??[])if(spec.visible){
      add(spec.origin);
      if(spec.kind==='distance')add(spec.source);
    }
    const used=new Set();
    for(const p of settings?.paths??[])if(p.visible){
      add(p.target);
      if(p.target.startsWith('fleet:'))used.add(p.target);
    }
    for(const g of settings?.fleets??[])if(used.has('fleet:'+g.name)){
      for(const member of g.members)wanted.add(member);
      groups.set('fleet:'+g.name,g.members.map(id=>'sat:'+id));
    }
    const next=JSON.stringify([[...wanted],Array.from(groups)]);
    if(!refresh&&signature===next)return task;
    const refreshing=refresh&&signature===next;
    signature=next;
    invalidate();
    const version=++generation;
    ids=[...wanted];error='';missing=[];processed=0;
    const staged=refresh?new Map():new Map([...rows].filter(([id])=>wanted.has(id)));
    const remaining=ids.filter(id=>!staged.has(id));
    processed=staged.size;
    pending=remaining.length>0;
    function commit(){
      if(!error||!refreshing)rows=staged;
      project=rows.size?{records:Array.from(rows.values()),lab:{groups:Array.from(groups,([id,members])=>({id,members}))}}:undefined;
      processed=rows.size+missing.length;
      signal();
    }
    if(!pending){task=Promise.resolve();commit();return task;}
    // Keep the last complete frame visible through a catalog refresh.
    // Never expose a mix of old and new elements to the renderer.
    if(!refreshing){project=undefined;rows=new Map(staged);}
    const invalidated=new Promise(resolve=>{invalidate=resolve;});
    const update=(async()=>{
      // Let the caller finish committing the controls before callbacks fire.
      await Promise.resolve();
      try{
        for(let i=0;i<remaining.length;i+=256){
          if(generation!==version)return;
          if(inFlight){
            try{await inFlight;}catch{/* The originating lookup reports its own error. */}
            if(generation!==version)return;
          }
          const batch=remaining.slice(i,i+256);
          let reply;
          try{inFlight=read(batch);reply=await inFlight;}
          finally{inFlight=undefined;}
          if(generation!==version)return;
          for(let j=0;j<batch.length;j++){
            const row=reply[j],id=batch[j];
            if(row?.[0]===id)staged.set(id,row);
            else missing.push(id);
          }
          processed=staged.size+missing.length;
          if(processed<ids.length)notify(status());
        }
      }catch(e){if(version===generation)error=e.message||'Unable to read catalog elements.';}
      if(version===generation){pending=false;commit();}
    })();
    task=Promise.race([update,invalidated]);
    notify(status());
    return task;
  }
  function cancel(){
    if(!pending)return;
    generation++;invalidate();pending=false;error='Catalog lookup canceled.';task=Promise.resolve();signal();
  }
  function verify(version){
    if(version!==generation)throw Error('Pinned sources changed. Retry with the new selection.');
    if(pending||error||missing.length)throw Error(error||(pending?'Loading pinned spacecraft.':
      'Missing catalog elements for '+missing.slice(0,6).join(', ')+(missing.length>6?' and '+(missing.length-6)+' more.':'.')));
  }
  async function ready(signal){
    const version=generation;
    let abort;
    try{
      if(signal?.aborted)throw new DOMException('Canceled','AbortError');
      if(signal)await Promise.race([task,new Promise((_,reject)=>{
        abort=()=>reject(new DOMException('Canceled','AbortError'));
        signal.addEventListener('abort',abort,{once:true});
      })]);
      else await task;
    }finally{if(abort)signal.removeEventListener('abort',abort);}
    verify(version);
    return ()=>verify(version);
  }
  return {sync,status,cancel,ready,refresh:()=>sync(display,true),watch(fn){notify=fn;notify(status());},
    get rows(){return rows;},get project(){return project;}};
}

const EARTH_RADIUS = 6378.137;
const ROTATION = 7.292115e-5;
const DAY = 86400000;
const TRAIL_SECONDS = [0, 18, 36, 54, 72, 90];
const ORBIT_BAND = { LEO: 1, MEO: 2, GEO: 3, HEO: 4 };

// A camera/layer edit often resends exactly the same isolated GP catalog.
// Compare every field in order, including metadata. Custom trajectories have
// nested definitions and caches of their own, so always prepare those anew.
function sameElements(rows,pinned){
  if(rows.length!==pinned.size)return false;
  let index=0;
  for(const a of pinned.values()){
    const b=rows[index++];
    if(a.length>16||a.length!==b.length)return false;
    for(let i=0;i<a.length;i++){
      if(a[i]===b[i])continue;
      if(i!==15||!Array.isArray(a[i])||!Array.isArray(b[i])||a[i].length!==b[i].length||
        a[i].some((v,j)=>v!==b[i][j]))return false;
    }
  }
  return true;
}

// A live near-Earth SGP4 record has 55 unused deep-space coefficients.
// Share their zero values in the catalog worker only. Preserve every
// mutable field and any unfamiliar record from a different library.
// WASM copies these into a newly calloc'd batch, where absent fields
// already have exactly the same zero value.
const deepDefaults = Object.freeze({
    irez:0, d2201:0, d2211:0, d3210:0, d3222:0, d4410:0, d4422:0, d5220:0,
    d5232:0, d5421:0, d5433:0, dedt:0, del1:0, del2:0, del3:0, didt:0,
    dmdt:0, dnodt:0, domdt:0, e3:0, ee2:0, peo:0, pgho:0, pho:0,
    pinco:0, plo:0, se2:0, se3:0, sgh2:0, sgh3:0, sgh4:0, sh2:0,
    sh3:0, si2:0, si3:0, sl2:0, sl3:0, sl4:0, xfact:0, xgh2:0,
    xgh3:0, xgh4:0, xh2:0, xh3:0, xi2:0, xi3:0, xl2:0, xl3:0,
    xl4:0, xlamo:0, zmol:0, zmos:0, atime:0, xli:0, xni:0,
});
function liveOrbit(r) {
  if (r.method!=='n' || r.custom) return r;
  const near = {
    __proto__:deepDefaults,
    error:r.error, satnum:r.satnum, epochyr:r.epochyr, epochdays:r.epochdays, ndot:r.ndot,
    nddot:r.nddot, bstar:r.bstar, inclo:r.inclo, nodeo:r.nodeo, ecco:r.ecco,
    argpo:r.argpo, mo:r.mo, no:r.no, jdsatepoch:r.jdsatepoch, isimp:r.isimp,
    method:r.method, aycof:r.aycof, con41:r.con41, cc1:r.cc1, cc4:r.cc4,
    cc5:r.cc5, d2:r.d2, d3:r.d3, d4:r.d4, delmo:r.delmo,
    eta:r.eta, argpdot:r.argpdot, omgcof:r.omgcof, sinmao:r.sinmao, t:r.t,
    t2cof:r.t2cof, t3cof:r.t3cof, t4cof:r.t4cof, t5cof:r.t5cof, x1mth2:r.x1mth2,
    x7thm1:r.x7thm1, mdot:r.mdot, nodedot:r.nodedot, xlcof:r.xlcof, xmcof:r.xmcof,
    nodecf:r.nodecf, gsto:r.gsto, operationmode:r.operationmode, init:r.init, a:r.a,
    alta:r.alta, altp:r.altp,
    batchIndex:0,
  };
  // Fall back to the library record if a field is added or nonzero.
  for (const field in r) if (near[field]!==r[field]) return r;
  return near;
}

// Retain the feed's exact input rows independently of both the mutable
// SGP4 working records and the project overlay. A refresh only replaces
// the feed. Closing a scenario immediately reveals its latest revision.
export function catalogLayers(library) {
  let live = new Map(), source = new Map(), pinned = new Map(), overlay = new Map();
  let metadata = { sources: [], version: 0 }, isolated = false;
  function merged() {
    if (isolated) return overlay;
    if (!overlay.size) return live;
    const catalog = new Map(overlay);
    for (const [id, object] of live) if (!overlay.has(id)) catalog.set(id, object);
    return catalog;
  }
  return {
    get metadata() { return metadata; },
    get live() { return live; },
    get pinnedIds() { return pinned.keys(); },
    refresh({ elements, objects, pushFallbacks, ...info },retainOnEmpty=false) {
      const next = prepareCatalog(elements, library, objects, liveOrbit);
      const rows = new Map(elements.map(record => [record[0], record]));
      // The host validates only the incoming format. Verify orbital states
      // locally in the catalog worker, before any overlay or WASM batch.
      let rejected = 0;
      for (const [id, backup] of Object.entries(pushFallbacks ?? {})) {
        const candidate = next.get(id);
        const state = candidate && stateAt(candidate.satrec, candidate.epoch, library);
        const finite = v => v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
        if (finite(state?.position) && finite(state?.velocity)) {
          if(objects?.[id]?.[5])candidate.identity=objects[id][5];
          continue;
        }
        rejected++;
        next.delete(id);
        rows.delete(id);
        const prior = live.has(id) && source.get(id);
        const fallback = prior && (!backup || prior[2] > backup[2]) ? prior : backup;
        if (!fallback) continue;
        const restored = prepareCatalog([fallback], library, objects).get(id);
        if (restored) {
          if(fallback===prior)restored.identity=live.get(id).identity;
          next.set(id, restored);
          rows.set(id, fallback);
        }
      }
      if(retainOnEmpty&&live.size&&!next.size)throw Error('The new catalog has no usable orbits.');
      if (rejected) info.rejectedPushes = rejected;
      live = next;
      source = rows;
      metadata = info;
      return merged();
    },
    scenario(records, only = false) {
      if(only&&isolated&&sameElements(records,pinned))return overlay;
      const rows = new Map();
      for (const row of records) {
        const [id] = row;
        if (rows.has(id)) throw new Error('A satellite appears twice in the scenario.');
        const original=only&&row.length<=16?row.slice():row;
        if(original!==row&&Array.isArray(row[15]))original[15]=row[15].slice();
        rows.set(id, original);
      }
      const next = prepareCatalog(records, library);
      if (next.size !== rows.size) throw new Error('The scenario contains unusable orbital elements.');
      pinned = rows;
      isolated = only;
      overlay = next;
      return merged();
    },
    identity(id, fallback) {
      const [code,date,status,site]=(live.get(id)?.identity??'').split('|');
      const [prior,launch]=(fallback??'').split('|');
      const matches=!code||!prior||code===prior;
      const info={};
      if(code||prior)info.designator=code||prior;
      if(date||matches&&launch)info.launchDate=date||launch;
      if(status)info.status=status;
      if(site)info.site=site;
      return info;
    },
    record(id, liveOnly = false) {
      if (!liveOnly && pinned.has(id)) return pinned.get(id);
      if (isolated && !liveOnly) return null;
      const object = live.get(id);
      if (!object) return null;
      const row = source.get(id).slice(0, 12);
      // Keep metadata at the same offsets for short TLEs and full OMMs.
      row.length = 12;
      row[1] = object.name;
      row.push(object.type, object.owner, object.orbit, object.purposes);
      return row;
    },
  };
}

// Rolling SGP4 samples for accelerated Earth playback. Only the active
// interval goes to the GPU. Each future endpoint becomes the next start,
// so steady playback needs just one propagation per interval.
export function globeBuffer(time, rate) {
  const start = Math.trunc(time);
  const step = rate >= 360 ? 240000 : 60000;
  const capacity = rate >= 360 ? 4 : 3;
  const samples = [];
  let displayed;
  return {
    get through() { return samples.at(-1)?.time ?? start; },
    get next() {
      if (samples.length === capacity) return null;
      return samples.length ? this.through + step : start;
    },
    push(sample) {
      // A project may contain only a finite ephemeris that has not yet
      // started. A valid empty snapshot must still advance the clock.
      if (sample.time !== this.next || !sample.ids) throw new Error('Missing globe sample');
      samples.push(sample);
    },
    advance(time) {
      while (samples.length > 2 && time >= samples[1].time) samples.shift();
      if (samples.length < 2 || displayed === samples[0]) return null;
      displayed = samples[0];
      return bracketGlobe(samples[0], samples[1]);
    },
  };
}

// Fast playback spans minutes of simulated time between worker updates.
// Keep endpoint positions and velocities in the same order, even when a
// decaying object drops out of SGP4 during that interval.
export function bracketGlobe(first, last) {
  const span = (last.time - first.time) / 1000;
  if (!(span > 0)) return first;
  let aligned = first.ids.length === last.ids.length;
  for (let i = 0; aligned && i < first.ids.length; i++) aligned = first.ids[i] === last.ids[i];
  if (aligned) return { ...first, span, end: last.heads };
  const index = new Map();
  for (let i = 0; i < last.ids.length; i++) index.set(last.ids[i], i);
  const end = new Float32Array(first.heads.length);
  let count = 0;
  for (let i = 0; i < first.ids.length; i++) {
    const j = index.get(first.ids[i]);
    if (j === undefined) {
      first.counts[0]--;
      first.counts[first.heads[7 * i + 6]]--;
      continue;
    }
    first.ids[count] = first.ids[i];
    first.heads.copyWithin(7 * count, 7 * i, 7 * i + 7);
    if (first.mapHistory && count !== i) {
      const { states, count: knots } = first.mapHistory;
      const stride = knots * 8;
      states.copyWithin(count * stride, i * stride, (i + 1) * stride);
    }
    end.set(last.heads.subarray(j * 7, j * 7 + 7), count * 7);
    count++;
  }
  return { ...first, span, heads: first.heads.subarray(0, count * 7), ids: first.ids.subarray(0, count), end: end.subarray(0, count * 7) };
}

// Use fixed epochs so that clock ticks, pans and worker lookahead reuse the
// same propagated states. One history cache belongs to one catalog/overlay.
// Each satellite owns consecutive (position + valid, velocity) RGBA texels.
// Coarsen sampling for very long tails or dense catalogs instead of retaining
// unbounded playback history. No texture or propagation cost off the map.
export function mapHistorySampler() {
  const epochs = new Map();
  let previous;
  return (frame, catalog, duration, sampleAt) => {
    const n = frame.ids.length;
    if (!n || !(duration > 0) || !Number.isFinite(duration)) {
      epochs.clear();
      previous = undefined;
      return;
    }
    const capacity = Math.max(2, Math.min(96, Math.floor(8 * 1024 * 1024 / (32 * catalog.size))));
    const step = Math.max(n < 512 ? 30 : 120, Math.ceil(duration / (capacity - 1)));
    const newest = Math.floor((frame.time - 1000) / (1000 * step)) * (1000 * step);
    const first = (frame.time - newest) / 1000;
    const count = 1 + Math.max(0, Math.ceil((duration - first) / step));
    // Custom markers are updated every frame with reused scratch arrays.
    // A transferred worker texture, by contrast, has a detached backing store.
    if (previous?.states.byteLength && previous.newest === newest && previous.step === step &&
        previous.count === count && previous.ids.length === n && frame.ids.every((id,i)=>id===previous.ids[i])) {
      return {first, step, count, states:previous.states};
    }
    const times = Array.from({length:count}, (_,i)=>newest-i*step*1000);
    for (const t of epochs.keys()) if (!times.includes(t)) epochs.delete(t);
    const states = new Float32Array(Math.ceil(n * count * 2 / 1024) * 4096);
    for (let j = 0; j < count; j++) {
      const t = times[j];
      if (!epochs.has(t)) epochs.set(t, sampleAt(t));
      const {ids, heads} = epochs.get(t);
      let lookup;
      for (let i = 0; i < n; i++) {
        const dst = (i * count + j) * 8;
        if (j && !states[dst - 5]) continue; // Never bridge a finite arc's gap.
        let src = i;
        if (ids[i] !== frame.ids[i]) {
          if (!lookup) {
            lookup = new Map();
            for (let k = 0; k < ids.length; k++) lookup.set(ids[k], k);
          }
          src = lookup.get(frame.ids[i]);
          if (src === undefined) continue;
        }
        src *= 7;
        states[dst] = heads[src]; states[dst+1] = heads[src+1]; states[dst+2] = heads[src+2];
        states[dst+3] = 1;
        states[dst+4] = heads[src+3]; states[dst+5] = heads[src+4]; states[dst+6] = heads[src+5];
      }
    }
    previous = {newest, step, count, states, ids:frame.ids.slice()};
    return {first, step, count, states};
  };
}

export function searchGlobe(catalog, input, limit = 10, pinned = []) {
  const query = input.trim().toLowerCase();
  const matches = [];
  function add(object) {
    if (object) matches.push({ id: object.id, name: object.name, orbit: object.orbit });
  }
  if (!query) {
    for (const id of new Set([...pinned, '25544', '20580', '48274', '46'])) {
      if (matches.length >= limit) break;
      add(catalog.get(id));
    }
  } else {
    const exact = catalog.get(query);
    add(exact);
    for (const object of catalog.values()) {
      if (object !== exact && matchesQuery(object, query)) add(object);
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

// Keep the compact suggestion API for Studio pickers. The explorer browses
// the whole catalog in pages and ranks an exact name or ID above substrings.
export function catalogPage(catalog, { query = '', orbit = '', type = '', owner='',purpose='',page = 0, recent = [], idsOnly=false } = {}, pinned = []) {
  const text = query.trim().toLowerCase();
  const size = 24;
  const ranks = [[], [], [], []];
  const eligible = object => (!orbit || orbit === object.orbit) && (!type || type === object.type)
    &&(!owner||owner===(object.owner||'unknown'))
    &&(!purpose||(object.purposes?.length?object.purposes.includes(purpose):purpose==='unknown'));
  // Bulk selection is a point-in-time set. No orbit records, rendered
  // elements or per-page searches are needed for style-only groups.
  if(idsOnly){
    const ids=[];
    for(const o of catalog.values())if(eligible(o)&&matchesQuery(o,text))ids.push(o.id);
    return ids;
  }
  const priority = new Set([...recent, ...pinned, '25544', '20580', '48274', '46']);
  if (!text) {
    for (const id of priority) {
      const object = catalog.get(id);
      if (object && eligible(object)) ranks[0].push(object);
    }
  }
  for (const object of catalog.values()) {
    if (!eligible(object) || (!text && priority.has(object.id)) || !matchesQuery(object, text)) continue;
    let rank = 3;
    if (text) {
      const name = object.name.toLowerCase();
      if (object.id === text) rank = 0;
      else if (name === text) rank = 1;
      else if (name.startsWith(text) || object.id.startsWith(text)) rank = 2;
    }
    ranks[rank].push(object);
  }
  const total = ranks.reduce((n, rank) => n + rank.length, 0);
  page = Math.max(0, Math.min(Math.ceil(total / size) - 1, Number.isInteger(page) ? page : 0));
  const first = page * size;
  const items = [];
  // Transfer only this page to the main thread, even for tens of thousands of matches.
  let offset = first;
  for (const rank of ranks) {
    for (let i = offset; i < rank.length && items.length < size; i++) {
      const { id, name, orbit, type } = rank[i];
      items.push({ id, name, orbit, type });
    }
    offset = Math.max(0, offset - rank.length);
    if (items.length === size) break;
  }
  return { page, total, first, items };
}

function inFrame(x, y, z, view) {
  const [ox, oy, oz] = view.position;
  const dx = x - ox, dy = y - oy, dz = z - oz;
  const forward = dx * view.forward[0] + dy * view.forward[1] + dz * view.forward[2];
  // Keep a margin for camera motion and for trails whose head has already left the frame.
  const padding = 0.14 + Math.max(0, forward) * 0.26;
  if (forward < -padding) return false;
  const horizontal = dx * view.right[0] + dy * view.right[1] + dz * view.right[2];
  const vertical = dx * view.up[0] + dy * view.up[1] + dz * view.up[2];
  if (Math.abs(horizontal) > forward * view.tanX + padding || Math.abs(vertical) > forward * view.tanY + padding) return false;

  // Ignore shots through the solid Earth, with a small margin for limb crossings.
  const rayLength = dx * dx + dy * dy + dz * dz;
  const closest = -(ox * dx + oy * dy + oz * dz) / rayLength;
  if (closest <= 0 || closest >= 1) return true;
  const radial = Math.hypot(ox + dx * closest, oy + dy * closest, oz + dz * closest);
  return radial > 0.97;
}

export function orbitalSnapshot(catalog, time, selectedId, view, trails, satellite, scratch) {
  const now = time / DAY + 2440587.5;
  const span = view.trailSeconds ?? 90;
  const ages = view.globe || !trails || !(span>0) ? [0] :
    span===90 ? TRAIL_SECONDS : TRAIL_SECONDS.map(age=>age*span/90);
  const epochs = ages.map(age => now - age / 86400);
  const rotations = epochs.map(epoch => {
    const angle = satellite.gstime(epoch);
    return [Math.cos(angle), Math.sin(angle)];
  });
  // The dedicated project layer can reuse its backing store. Worker replies
  // are transferred to another thread and must keep their own buffers.
  const heads = scratch?.heads ?? new Float32Array(catalog.size * 7);
  // A globe turn changes the whole frustum. Keep all heads resident and
  // derive short trails from Earth-fixed velocities on the GPU instead.
  const ids = view.globe ? (scratch?.ids ?? new Uint32Array(catalog.size)) : null;
  // Ride strips vary with the frustum and available history. Each head
  // carries its own ID, orbit band and first line vertex. The next offset
  // ends its strip, including the empty strips outside the camera view.
  const rideKeys = view.globe ? null : new Uint32Array(3 * catalog.size);
  const counts = view.globe ? [0, 0, 0, 0, 0, 0] : null;
  let lines = new Float32Array(view.globe ? 0 : 7 * 2 * 5 * 1100);
  let headOffset = 0;
  let lineOffset = 0;
  const samples = new Float32Array(7 * epochs.length);

  function sample(satrec, step, target, offset) {
    const sampleTime = time - ages[step] * 1000;
    const state = stateAt(satrec, sampleTime, satellite, epochs[step]);
    if (!state?.position || !state.velocity) return false;
    const { x, y, z } = state.position;
    if (!Number.isFinite(x) || x * x + y * y + z * z < 6320 ** 2) return false;
    target[offset + 6] = TRAIL_SECONDS[step] / 90;
    // Match rideState for trajectories with measured Earth orientation.
    // Keep the shared sidereal rotation below for the ordinary TLE batch.
    if (satrec.custom && hasEarthOrientation(satrec.custom.forces)) {
      const { position: p, velocity: v } = temeToEarthFixed(state, sampleTime, satrec.custom.forces, satellite);
      target[offset] = p.x / EARTH_RADIUS;
      target[offset + 1] = p.z / EARTH_RADIUS;
      target[offset + 2] = -p.y / EARTH_RADIUS;
      target[offset + 3] = v.x / EARTH_RADIUS;
      target[offset + 4] = v.z / EARTH_RADIUS;
      target[offset + 5] = -v.y / EARTH_RADIUS;
      return true;
    }
    const [cosine, sine] = rotations[step];
    const vx = state.velocity.x + ROTATION * y;
    const vy = state.velocity.y - ROTATION * x;
    target[offset] = (x * cosine + y * sine) / EARTH_RADIUS;
    target[offset + 1] = z / EARTH_RADIUS;
    target[offset + 2] = (x * sine - y * cosine) / EARTH_RADIUS;
    target[offset + 3] = (vx * cosine + vy * sine) / EARTH_RADIUS;
    target[offset + 4] = state.velocity.z / EARTH_RADIUS;
    target[offset + 5] = (vx * sine - vy * cosine) / EARTH_RADIUS;
    return true;
  }

  for (const { id, satrec, orbit } of catalog.values()) {
    if (view.localCustom && satrec.custom || view.overlayIds?.has(id)) continue;
    if ((!ids && id === selectedId) || !sample(satrec, 0, samples, 0)) continue;
    if (ids) {
      const band = ORBIT_BAND[orbit] ?? 5;
      ids[headOffset / 7] = Number(id);
      counts[band]++;
      counts[0]++;
      samples[6] = band;
      heads.set(samples, headOffset);
      headOffset += 7;
      continue;
    }
    const key = headOffset / 7 * 3;
    rideKeys[key] = Number(id);
    rideKeys[key+1] = ORBIT_BAND[orbit] ?? 5;
    rideKeys[key+2] = lineOffset / 7;
    heads.set(samples.subarray(0, 7), headOffset);
    headOffset += 7;
    if (!trails || !inFrame(samples[0], samples[1], samples[2], view)) continue;
    for (let step = 1; step < ages.length; step += 1) {
      const offset = step * 7;
      if (!sample(satrec, step, samples, offset)) break;
      if (lineOffset + 14 > lines.length) {
        const larger = new Float32Array(lines.length * 2);
        larger.set(lines);
        lines = larger;
      }
      lines.set(samples.subarray(offset - 7, offset + 7), lineOffset);
      lineOffset += 14;
    }
  }

  if (ids) return { time, heads: heads.subarray(0, headOffset), ids: ids.subarray(0, counts[0]), counts };
  return { time, heads: heads.subarray(0, headOffset), lines: lines.slice(0, lineOffset), rideKeys:rideKeys.subarray(0,headOffset/7*3) };
}
