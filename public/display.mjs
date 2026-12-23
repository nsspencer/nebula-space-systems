import {captureSettings,shotSettings,catalogColors,catalogStyleMap,skyColors as COLORS,skySizes as SIZES} from './workspace-view.mjs';

// A source can publish a mixture of fresh and old elements. Compare the
// selected object's epoch with the displayed time, including during replay.
export const distantEpoch=(time,epoch)=>Number.isFinite(epoch)&&Math.abs(time-epoch)>3.5*86400000;
export function catalogCaption(record,time,band){
  const age=distantEpoch(time,record[2])?' · '+Math.round(Math.abs(time-record[2])/86400000)+' d from epoch':'';
  return 'NORAD '+record[0]+(band&&record[14]&&record[14]!=='unknown'?' · '+record[14]:'')+age;
}

// Changing either canvas dimension can immediately allocate a new backing
// store. Shrink before growing to avoid the cross-product of two large axes.
export function sizeSurface(canvas,width,height){
  if(height<canvas.height)canvas.height=height;
  if(canvas.width!==width)canvas.width=width;
  if(canvas.height!==height)canvas.height=height;
}

export const DEFAULT_FILTERS = Object.freeze({ query: '', type: '', orbit: '', owner: '', purpose: '', light: 'all', elevation: 0 });
export const DEFAULT_APPEARANCE = Object.freeze({ color: 'sunlight', size: 'standard' });
export const TRAIL_SECONDS = 90;
export const TRAIL_STEPS = 18;

export const TYPES = { payload: 'Payload', 'rocket-body': 'Rocket body', debris: 'Debris', unknown: 'Unknown' };
export const ORBITS = { LEO: 'Low Earth (LEO)', MEO: 'Medium Earth (MEO)', GEO: 'Geosynchronous (GEO)', HEO: 'High or elliptical (HEO)', unknown: 'Unknown' };

export const GOLD = [238, 187, 123];
export const BLUE = [131, 198, 222];
const UNKNOWN = [162, 171, 179];
const UNLISTED = 'unknown';

const PURPOSE_COLORS = {
  Communications: GOLD, Navigation: [110, 213, 214], 'Earth observation': [151, 206, 141], Weather: [109, 164, 241],
  Science: [188, 159, 237], 'Spaceflight & support': [247, 211, 146], 'Defense & intelligence': [241, 132, 131],
  'Technology & education': [227, 153, 200], 'Other mission': [168, 191, 163],
};
const OWNER_COLORS = {
  US: GOLD, PRC: [241, 128, 127], CIS: BLUE, UK: [189, 154, 242], JPN: [240, 162, 204], IND: [151, 205, 134],
  FR: [162, 178, 249], ESA: [124, 220, 184], ISS: [250, 213, 156], CA: [222, 143, 168], GER: [227, 164, 107],
};
const OTHER_OWNERS = [[108, 201, 183], [219, 158, 236], [233, 173, 115], [157, 187, 237], [236, 153, 147], [151, 202, 132], [161, 164, 239], [230, 203, 133]];
const TYPE_COLORS = { payload: GOLD, 'rocket-body': BLUE, debris: [210, 152, 226] };
const SPEED = { low: [105, 143, 220], middle: [119, 207, 208], high: [250, 192, 115], max: 9 };
const RANGE_RATE = { low: [105, 194, 238], middle: [194, 192, 179], high: [248, 150, 104], max: 8 };

export function validAppearance(input) {
  return {
    color: COLORS.includes(input?.color) ? input.color : DEFAULT_APPEARANCE.color,
    size: SIZES.includes(input?.size) ? input.size : DEFAULT_APPEARANCE.size,
  };
}

export function isFiltered(filters) {
  return Object.keys(DEFAULT_FILTERS).some(key => filters[key] !== DEFAULT_FILTERS[key]);
}

export function matchesQuery(point, query) {
  if (!query || point.name.toLowerCase().includes(query) || point.id.includes(query)) return true;
  // The original catalog name and the historical alias refer to the same NORAD ID.
  return point.id === '46' && 'grab 1 solrad 1 (greb)'.includes(query.replaceAll('-', ' '));
}

export function skyMarkerAllowed(id,mask){
  return (!mask?.only||mask.only.has(id))&&!mask?.hidden?.has(id);
}

export function matchesFilters(point, filters) {
  if(filters.markerMask&&!skyMarkerAllowed(point.id,filters.markerMask))return false;
  const owner = point.owner || UNLISTED;
  const purposes = point.purposes.length ? point.purposes : [UNLISTED];
  return point.elevation >= filters.elevation
    && (!filters.type || filters.type === point.type)
    && (!filters.orbit || filters.orbit === point.orbit)
    && (!filters.owner || filters.owner === owner)
    && (!filters.purpose || purposes.includes(filters.purpose))
    && (filters.light === 'all' || point.sunlit === (filters.light === 'sunlit'))
    && matchesQuery(point, filters.query);
}

export function ownerName(code, names) {
  return !code || code === UNLISTED ? 'Unknown' : names[code] ?? code;
}

const clamp = number => Math.max(0, Math.min(1, number));
const interpolate = (start, end, ratio) => start.map((value, index) => Math.round(value + (end[index] - value) * ratio));

function gradient(palette, ratio) {
  return ratio <= .5 ? interpolate(palette.low, palette.middle, ratio * 2) : interpolate(palette.middle, palette.high, (ratio - .5) * 2);
}

function ownerColor(owner) {
  if (!owner || owner === UNLISTED) return UNKNOWN;
  if (OWNER_COLORS[owner]) return OWNER_COLORS[owner];
  let hash = 0;
  for (const character of owner) hash = Math.imul(31, hash) + character.charCodeAt(0);
  return OTHER_OWNERS[(hash >>> 0) % OTHER_OWNERS.length];
}

const purposeColorKey = point => point.displayPurpose ?? point.purposes[0];

const rgb=hex=>[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];
const defaultBands=Object.fromEntries(Object.entries(catalogColors).map(([key,color])=>[key,rgb(color)]));

// Compile once per edit. Only send the membership mask to the propagation
// worker. Live intervals, exact captures and both renderers use the same IDs.
export function skyMarkerPlan(display){
  const styles=catalogStyleMap(display),bands={...defaultBands};
  for(const [key,row] of Object.entries(display.catalog??{}))bands[key]=rgb(row.color);
  const only=display.fleetFilter?new Set(display.fleets.find(g=>'fleet:'+g.name===display.fleetFilter).members):null;
  let hidden;
  const tints=new Map();
  if(styles)for(const [id,style] of styles){
    if(style.visible===false)(hidden??=new Set()).add(String(id));
    if(style.color&&!tints.has(style.color))tints.set(style.color,rgb(style.color));
  }
  return {styles,bands,tints,mask:only||hidden?{only,hidden}:null};
}

export function skyMarkerColor(point,appearance,focus=false){
  const plan=appearance.markers,hex=plan?.styles?.get(+point.id)?.color;
  if(hex)return plan.tints.get(hex);
  if(appearance.color==='orbit')return (plan?.bands??defaultBands)[point.orbit]??UNKNOWN;
  return focus&&appearance.color==='sunlight'?GOLD:markerColor(point,appearance.color);
}

export function skyMarkerRadius(point,appearance,scale){
  const size=appearance.markers?.styles?.get(+point.id)?.size;
  const base=size!=null?size/2:markerRadius(point,appearance.size)*scale*(appearance.catalog?.[point.orbit]?.scale??1);
  return base*(appearance.markerScale??1);
}

export function markerColor(point, mode) {
  if(mode==='orbit')return defaultBands[point.orbit]??UNKNOWN;
  if (mode === 'speed') return gradient(SPEED, clamp(point.speed / SPEED.max));
  if (mode === 'rangeRate') return gradient(RANGE_RATE, clamp((point.rangeRate / RANGE_RATE.max + 1) / 2));
  if (mode === 'owner') return ownerColor(point.owner);
  if (mode === 'purpose') return PURPOSE_COLORS[purposeColorKey(point)] ?? UNKNOWN;
  if (mode === 'type') return TYPE_COLORS[point.type] ?? UNKNOWN;
  return point.sunlit ? GOLD : BLUE;
}

export function markerRadius(point, mode) {
  if (mode === 'standard') return point.old ? .61 : .93 + Math.min(1, 1800 / point.range) * .57;
  if (mode === 'equal') return 1.25;
  const rangeScale = 1 - Math.log(Math.max(350, point.range) / 350) / Math.log(42000 / 350);
  const metric = { speed: point.speed / SPEED.max, range: rangeScale, elevation: point.elevation / 90 };
  return .64 + clamp(metric[mode]) * 1.95;
}

export const SIZE_LEGENDS = {
  speed: { label: 'Relative speed', low: '0', high: '9+ km/s' },
  range: { label: 'Distance', low: 'Farther', high: 'Nearer' },
  elevation: { label: 'Elevation', low: '0°', high: '90°' },
};

export function colorLegend(mode, points, owners, trails = true,seconds=TRAIL_SECONDS,markers) {
  if(mode==='orbit'){
    const items=Object.entries(markers?.bands??defaultBands);
    if(points.some(p=>!Object.hasOwn(defaultBands,p.orbit)))items.push(['Unknown',UNKNOWN]);
    return {title:'Orbit class',items};
  }
  if (mode === 'sunlight') {
    const items = [['Sunlit', GOLD], ['Earth shadow', BLUE]];
    if (trails&&seconds>0) items.push([`${seconds} s tail`, null]);
    return { items };
  }
  if (mode === 'speed') return { title: 'Relative speed (km/s)', ramp: SPEED, marks: ['0', '4.5', '9+'] };
  if (mode === 'rangeRate') return { title: 'Range rate (km/s)', ramp: RANGE_RATE, marks: ['−8 approach', '0', '+8 recede'] };
  const key = point => (mode === 'purpose' ? purposeColorKey(point) : point[mode]) || UNLISTED;
  const groups = new Map();
  for (const point of points) {
    const value = key(point);
    const group = groups.get(value);
    if (group) group.count += 1;
    else groups.set(value, { count: 1, point });
  }
  const entries = [...groups].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
  const seen = entries.filter(([value]) => value !== UNLISTED).slice(0, 6);
  if (groups.has(UNLISTED)) seen.push([UNLISTED, groups.get(UNLISTED)]);
  const titles = { owner: 'Catalog owner', purpose: 'Published purpose', type: 'Object type' };
  return {
    title: titles[mode],
    items: seen.map(([value, group]) => {
      const label = mode === 'owner' ? ownerName(value, owners) : mode === 'type' ? TYPES[value] : value === UNLISTED ? 'Unknown' : value;
      return [label, markerColor(group.point, mode)];
    }),
    hiddenGroups: entries.length - seen.length,
  };
}

// Intraframe VP8/WebM. Each WebP frame comes from the browser's native
// encoder. Independent keyframes keep the simulation clock deterministic even
// when rendering or waiting for ephemerides takes longer than a frame.
function uint(n,width=1){
  if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid presentation timestamp or size.');
  while(n>=256**width)width++;
  const bytes=new Uint8Array(width);
  for(let i=width-1;i>=0;i--){bytes[i]=n%256;n=Math.floor(n/256);}
  return bytes;
}
function element(id,...parts){
  const blob=new Blob(parts);
  let n=1;
  while(blob.size>=128**n-1)n++;
  return new Blob([uint(id),uint(128**n+blob.size,n),blob]);
}
function floating(n){
  const bytes=new DataView(new ArrayBuffer(8));bytes.setFloat64(0,n);return bytes;
}
export function movieHeader(width,height,fps,frames){
  const e=element;
  const header=e(0x1a45dfa3,e(0x4286,uint(1)),e(0x42f7,uint(1)),e(0x42f2,uint(4)),e(0x42f3,uint(8)),
    e(0x4282,'webm'),e(0x4287,uint(2)),e(0x4285,uint(2)));
  // One microsecond per tick. Each cluster starts at its own absolute timestamp.
  const info=e(0x1549a966,e(0x2ad7b1,uint(1000)),e(0x4d80,'Nebula Space Systems'),e(0x5741,'Nebula Space Systems'),e(0x4489,floating(frames*1e6/fps)));
  const video=e(0xe0,e(0xb0,uint(width)),e(0xba,uint(height)));
  const tracks=e(0x1654ae6b,e(0xae,e(0xd7,uint(1)),e(0x73c5,uint(1)),e(0x83,uint(1)),e(0x86,'V_VP8'),e(0x23e383,uint(Math.round(1e9/fps))),video));
  return new Blob([header,uint(0x18538067),Uint8Array.of(1,255,255,255,255,255,255,255),info,tracks]);
}
export function imageBlob(canvas,type,quality){
  if(typeof canvas.convertToBlob==='function')return canvas.convertToBlob({type,quality});
  return new Promise((ok,fail)=>canvas.toBlob(blob=>blob?ok(blob):fail(Error('This browser could not encode the requested dimensions.')),type,quality));
}
function movieCluster(packet,index,fps){
  const block=element(0xa3,Uint8Array.of(0x81,0,0,0x80),packet);
  return element(0x1f43b675,element(0xe7,uint(Math.round(index*1e6/fps))),block);
}
async function moviePacket(canvas,quality){
  const blob=await imageBlob(canvas,'image/webp',quality);
  // Inspect only each RIFF chunk header. The compressed payload stays a Blob.
  for(let pos=12;pos+8<=blob.size;){
    const header=new DataView(await blob.slice(pos,pos+8).arrayBuffer());
    const size=header.getUint32(4,true);
    if(header.getUint32(0)===0x56503820&&size>0&&size<=blob.size-pos-8)
      return blob.slice(pos+8,pos+8+size);
    pos+=8+size+(size%2);
  }
  throw Error('This browser did not provide a VP8 frame. Use a PNG still or a browser with lossy WebP encoding.');
}
export async function movieFrame(canvas,index,fps,quality){
  return movieCluster(await moviePacket(canvas,quality),index,fps);
}

// This is a per-job working-set estimate, not a measurement of free memory.
// Budget the output and encoder scratch separately from GPU and overlay surfaces.
export function presentationBudget(settings,sourceWidth=0,sourceHeight=0,memory=globalThis.navigator?.deviceMemory??4){
  const MiB=1024**2,limit=Math.min(768,Math.max(128,memory*96))*MiB;
  const output=settings.width*settings.height*4;
  const estimated=output*4+sourceWidth*sourceHeight*40;
  if(!Number.isSafeInteger(output)||output<=0||!Number.isFinite(estimated)||estimated>limit)
    throw Error('Capture needs about '+Math.ceil(estimated/MiB)+' MiB of working buffers. Reduce resolution or fit with margins to stay within '+Math.floor(limit/MiB)+' MiB.');
  return {estimated,limit,bufferLimit:Math.min(96*MiB,Math.floor(limit/5))};
}
// One record per shot. Never expand an export into a frame array.
export function presentationPlan(settings,startTime=0,project=null){
  const movie=settings.format==='webm',fps=settings.fps;
  const source=movie&&settings.shots?.length?settings.shots:[settings];
  let frames=0;
  const clips=source.map((shot,i)=>{
    const {offset=0,step=1,duration=0}=shot;
    const name=shot.name||'Shot '+(i+1);
    if(![offset,step,duration].every(Number.isFinite)||movie&&(!step||duration<0))throw Error(name+' needs a valid time range and a nonzero step.');
    const span=movie?Math.round(duration*1000):0;
    const first=startTime+Math.round(offset*1000),last=first+Math.sign(step)*span;
    const stride=Math.abs(step)*1000;
    // Match the scenario's integer millisecond clock. A short final step
    // includes the stop instant without duplicating a rounded endpoint.
    const count=movie&&shot.frameCount!==undefined?shot.frameCount:span?Math.max(1,Math.ceil((span-.5)/stride))+1:1;
    if(movie&&shot.frameCount!==undefined&&(!Number.isSafeInteger(count)||count<2))
      throw Error(name+' needs at least two frames.');
    const index=frames;
    frames+=count;
    if(!Number.isSafeInteger(frames)||![first,last].every(t=>Number.isSafeInteger(t)&&Math.abs(t)<=8.64e15))throw Error(name+' is outside the supported clock.');
    if(project&&(Math.min(first,last)<project.start||Math.max(first,last)>project.end))throw Error(name+' must be inside the scenario.');
    return {index,count,first,last,shot,name};
  });
  if(movie&&(!(fps>0)||fps>1e6||!Number.isSafeInteger(Math.round(frames*1e6/fps))||!Number.isSafeInteger(Math.round(1e9/fps))))
    throw Error('Choose a playback rate and duration within WebM timestamp precision.');
  return {frames,clips};
}
export function* presentationFrames(plan,from=0){
  for(const clip of plan.clips){
    const {count,first,last,shot,index}=clip;
    for(let j=Math.max(0,from-index);j<count;j++){
      if(shot.frameCount&&count>1){
        // Round relative to the earlier endpoint in both directions. Even
        // half-millisecond ties retrace exactly. The camera has its own
        // progress parameter when several frames share a simulation time.
        const sample=last<first?count-1-j:j;
        const span=Math.abs(last-first),steps=count-1;
        // Preserve millisecond ties even for a long span with many frames.
        const elapsed=Number.isSafeInteger(sample*span)?Math.round(sample*span/steps):
          Number((BigInt(sample)*BigInt(span)+BigInt(Math.floor(steps/2)))/BigInt(steps));
        const time=Math.min(first,last)+elapsed;
        yield {index:index+j,time,clip,fraction:j/(count-1)};
        continue;
      }
      const time=j===count-1?last:first+Math.sign(shot.step)*Math.round(j*Math.abs(shot.step)*1000);
      yield {index:index+j,time,clip,fraction:first===last?0:(time-first)/(last-first)};
    }
  }
}

// The frame displayed in the editor is one-based. Seek directly into the
// selected clip without constructing or rendering a preceding frame list.
export function presentationFrame(plan,number){
  if(!Number.isSafeInteger(number)||number<1||number>plan.frames)
    throw Error('Choose a frame from 1 to '+plan.frames+'.');
  return presentationFrames(plan,number-1).next().value;
}

// Recovery is opt-in. Store one keyframe per record. A transaction commits
// the frame and its cursor together so another tab cannot fork or resurrect it.
let database;
function movieDB(){
  if(!globalThis.indexedDB)throw Error('Movie recovery needs browser storage.');
  return database??=new Promise((resolve,reject)=>{
    const req=indexedDB.open('orbital-field-movie-recovery',1);
    req.onupgradeneeded=()=>{
      for(const name of ['jobs','recipes','frames'])req.result.createObjectStore(name);
    };
    req.onsuccess=()=>{
      const db=req.result;
      db.onversionchange=()=>{database=null;db.close();};
    db.onclose=()=>{database=null;};
      resolve(db);
    };
    req.onerror=()=>{database=null;reject(req.error);};
  });
}
async function transaction(names,mode,run){
  const db=await movieDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(names,mode);
    let request,error;
    tx.oncomplete=()=>resolve(request?.result);
    tx.onabort=()=>reject(error??(tx.error?.name==='QuotaExceededError'?
      Error('Browser storage is full. Save the completed portion or remove older recovery copies.'):tx.error??Error('Movie storage interrupted.')));
    function fail(e){error=e;try{tx.abort();}catch{reject(e);}}
    try{request=run(name=>tx.objectStore(name),fail);}catch(e){fail(e);}
  });
}
const readMovie=(name,key)=>transaction([name],'readonly',table=>table(name).get(key));
export async function savedMovies(){
  const rows=await transaction(['jobs'],'readonly',table=>table('jobs').getAll());
  return rows.sort((a,b)=>b.updated-a.updated);
}
export async function removeMovie(id){
  if(typeof id!=='string'||!id)throw Error('Choose a saved movie.');
  if(activeMovie===id)throw Error('Cancel this export first.');
  await transaction(['jobs','frames','recipes'],'readwrite',table=>{
    table('jobs').delete(id);
    table('recipes').delete(id);
    table('frames').delete(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]));
  });
}
function beginMovie(row,recipe){
  return transaction(['jobs','recipes'],'readwrite',table=>{
    table('recipes').add(recipe,row.id);
    table('jobs').add(row,row.id);
  });
}
async function keepFrame(row,packet){
  const next={...row,count:row.count+1,bytes:row.bytes+packet.size,updated:Date.now()};
  await transaction(['jobs','frames'],'readwrite',(table,fail)=>{
    const cursor=table('jobs').get(row.id);
    cursor.onsuccess=()=>{
      try{
        if(cursor.result?.count!==row.count)throw Error('This recovery copy changed in another window. Refresh the list.');
        table('frames').add(packet,[row.id,row.count]);
        table('jobs').put(next,row.id);
      }catch(e){fail(e);}
    };
  });
  return next;
}
async function packetAt(id,index){
  const blob=await readMovie('frames',[id,index]);
  if(!(blob instanceof Blob)||!blob.size)throw Error('Saved movie frame '+(index+1)+' is unavailable.');
  return blob;
}
function checkSignal(signal){
  if(signal?.aborted)throw new DOMException('Presentation canceled.','AbortError');
}
// A revision check for unintentional edits. Walk arrays directly, including
// long ephemerides. Do not stringify a second scenario or persist private inputs.
export async function movieRevision(project,context,signal){
  let a=2166136261,b=0x9e3779b9,work=0;
  function mix(n){a=Math.imul(a^n,16777619);b=Math.imul(b^n,2246822519);}
  function* visit(v){
    if(++work>=4096){work=0;yield;}
    if(Array.isArray(v)||ArrayBuffer.isView(v)){
      mix(1);mix(v.length);
      for(let i=0;i<v.length;i++)yield* visit(v[i]);
    }else if(v&&typeof v==='object'){
      mix(2);
      for(const key of Object.keys(v).sort()){
        if(v[key]===undefined)continue;
        yield* visit(key);yield* visit(v[key]);
      }
      mix(3);
    }else{
      mix(v===null?4:typeof v==='number'?5:typeof v==='string'?6:7);
      const s=String(v);mix(s.length);
      for(let i=0;i<s.length;i++){
        mix(s.charCodeAt(i));
        if((i&65535)===65535)yield;
      }
    }
  }
  const {name,start,end,epoch,mask,targets,records,lab,workspace:w,coverageDefinitions,provenance}=project??{};
  if(context?.display){
    const {capture,capturePresets,...display}=context.display;
    context={...context,display};
  }
  const source={name,start,end,epoch,mask,targets,records,lab,coverageDefinitions,provenance,
    defaults:w?.defaults,graphics:w?.graphics,appearance:w?.appearance,calculation:w?.calculation,units:w?.units,context};
  let deadline=performance.now()+6;
  checkSignal(signal);
  for(const _ of visit(source)){
    if(performance.now()>=deadline){
      await new Promise(resolve=>setTimeout(resolve,0));checkSignal(signal);deadline=performance.now()+6;
    }
  }
  return [a,b].map(n=>(n>>>0).toString(16).padStart(8,'0')).join('');
}
export async function movieSource(hooks,settings,startTime,project,{kind,width,height,camera,context}){
  const id=hooks.recovery;
  if(id!==true&&!(typeof id==='string'&&id))throw Error('Choose a recovery copy or start a new one.');
  const previous=id===true?null:await readMovie('jobs',id);
  if(id!==true&&!previous)throw Error('Movie recovery copy not found on this device and address.');
  if(!previous&&settings.format!=='webm')throw Error('Recovery is available for WebM movies.');
  if(previous){
    if(previous.kind!==kind)throw Error('Resume from the original '+previous.kind+' viewer.');
    if(previous.width!==width||previous.height!==height)
      throw Error('Restore the viewer to '+previous.width+' × '+previous.height+' CSS pixels. Current size is '+width+' × '+height+'.');
    if(previous.count===previous.total)throw Error('All frames are saved. Choose Save frames to export the movie.');
  }
  hooks.status?.('Checking movie inputs…');
  const revision=await movieRevision(project,context,hooks.signal);
  checkSignal(hooks.signal);
  if(previous){
    if(revision!==previous.revision)throw Error('The scenario, selection or graphics changed. Restore the original inputs or save the finished portion.');
    const recipe=await readMovie('recipes',id);
    if(!recipe||recipe.version!==1)throw Error('This movie recipe is unavailable.');
    settings=captureSettings(recipe.settings);startTime=previous.startTime;
    if(recipe.camera?.view!==camera?.view)throw Error('Restore the camera mode used by this movie.');
    if(recipe.camera)camera=shotSettings({from:recipe.camera}).from;
  }
  if(settings.format!=='webm')throw Error('Recovery is available for WebM movies.');
  const total=presentationPlan(settings,Math.round(startTime),project).frames;
  if(previous&&previous.total!==total)throw Error('The movie timeline has changed.');
  const row=previous??{id:Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join(''),
    name:project?.name??'Live',kind,revision,width,height,updated:Date.now(),startTime:Math.round(startTime),
    count:0,total,bytes:0,outputWidth:settings.width,outputHeight:settings.height,fps:settings.fps};
  return {settings,startTime:row.startTime,camera,row,create:!previous};
}

let encoding=false,activeMovie;
async function exclusive(hooks,run){
  if(encoding)throw Error('Another viewer is exporting. Wait for it to finish or cancel it first.');
  encoding=true;
  try{return await run();}
  catch(error){
    if(hooks.writable)try{await hooks.writable.abort();}catch{}
    throw error;
  }finally{activeMovie=null;encoding=false;}
}
function destination(writable,bufferLimit){
  const chunks=[];
  let bytes=0;
  return {
    emit(part){
      if(writable)return writable.write(part);
      // Include a reservation per Blob, even for tiny compressed frames.
      bytes+=part.size+1024;
      if(bytes>bufferLimit)throw Error('Output exceeds the in-memory download budget. Save directly to disk or save a shorter range.');
      chunks.push(part);
    },
    async finish(type){
      if(!writable)return new Blob(chunks,{type});
      await writable.close();return null;
    }
  };
}
// Save any completed prefix or a smaller excerpt. Rebase cluster timecodes,
// including nonintegral playback rates. No canvas, viewer or re-encoding.
export async function saveMovie(id,hooks={}){
  return exclusive(hooks,async()=>{
    const {signal,writable,progress}=hooks;
    checkSignal(signal);
    activeMovie=id;
    const row=await readMovie('jobs',id);
    if(!row?.count)throw Error('No completed frames in this recovery copy.');
    const {first=1,last=row.count}=hooks;
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||first>last||last>row.count)
      throw Error('Choose a completed frame range between 1 and '+row.count+'.');
    const n=last-first+1;
    const out=destination(writable,presentationBudget({width:1,height:1}).bufferLimit);
    await out.emit(movieHeader(row.outputWidth,row.outputHeight,row.fps,n));
    for(let i=0;i<n;i++){
      checkSignal(signal);
      progress?.(i,n);
      const packet=await packetAt(id,first-1+i);
      checkSignal(signal);
      await out.emit(movieCluster(packet,i,row.fps));
    }
    checkSignal(signal);
    const result=await out.finish('video/webm');
    progress?.(n,n);
    return result;
  });
}
export async function encodeViewer(settings,startTime,project,hooks={},render){
  if(hooks.previewFrame!==undefined&&(hooks.writable||hooks.recovery||hooks.checkpoint))
    throw Error('Preview a single frame without direct saving or movie recovery.');
  return exclusive(hooks,()=>encodeFrames(settings,startTime,project,hooks,render));
}
async function encodeFrames(settings,startTime,project,hooks,render){
  const {signal,progress=()=>{},writable,checkpoint,onCheckpoint,onFrame}=hooks;
  if(onFrame!==undefined&&typeof onFrame!=='function')throw TypeError('Provide a function for onFrame.');
  const {bufferLimit}=presentationBudget(settings);
  const {format,width,height,fps,quality}=settings;
  const plan=presentationPlan(settings,Math.round(startTime),project),{frames}=plan;
  // Progress fires before rendering. Frame observers instead receive the
  // finished layout, in sequence, with backpressure for streaming writers.
  async function draw(output,frame){
    const readouts=await render(output,frame.time,frame);
    checkSignal(signal);
    if(onFrame)await onFrame({index:frame.index,frames,time:frame.time,shot:frame.clip.name,
      shotFrame:frame.index-frame.clip.index,shotFrames:frame.clip.count,fraction:frame.fraction,
      camera:hooks.frameCamera?.()??null,
      width,height,readouts:settings.annotations?readouts??null:null});
  }
  checkSignal(signal);
  if(hooks.previewFrame!==undefined){
    const frame=presentationFrame(plan,hooks.previewFrame);
    const canvas=document.createElement('canvas');
    try{
      sizeSurface(canvas,width,height);
      if(canvas.width!==width||canvas.height!==height)throw Error('Preview size unavailable.');
      const {index,time,clip}=frame;
      progress(index,frames,time,clip.name,'Previewing');
      checkSignal(signal);
      await draw(canvas,frame);
      checkSignal(signal);
      const png=await imageBlob(canvas,'image/png');
      checkSignal(signal);
      progress(index,frames,time,clip.name,'Preview ready');
      return png;
    }finally{canvas.width=canvas.height=1;}
  }
  let row=checkpoint?.row;
  if(row){
    if(row.total!==frames||row.startTime!==Math.round(startTime)||format!=='webm')throw Error('Invalid recovery timeline.');
    activeMovie=row.id;
    if(checkpoint.create)await beginMovie(row,{version:1,settings,camera:checkpoint.camera});
    onCheckpoint?.({...row});
  }
  // A local recovery job needs no copy of the movie in JS memory. The user
  // can stream simultaneously or save any range from the completed records.
  const out=row&&!writable?null:destination(writable,bufferLimit);
  let output;
  try{
    if(format==='webm'&&out)await out.emit(movieHeader(width,height,fps,frames));
    for(const frame of presentationFrames(plan,row&&!out?row.count:0)){
      checkSignal(signal);
      const {index:i,time,clip}=frame;
      const replay=!!row&&i<row.count;
      progress(i,frames,time,clip.name,replay?'Copying':'Rendering');
      checkSignal(signal);
      let packet;
      if(replay)packet=await packetAt(row.id,i);
      else{
        if(!output){
          output=document.createElement('canvas');sizeSurface(output,width,height);
          if(output.width!==width||output.height!==height)throw Error('Output size unavailable.');
        }
        await draw(output,frame);
        checkSignal(signal);
        packet=format==='webm'?await moviePacket(output,quality/100):await imageBlob(output,'image/png');
        checkSignal(signal);
        if(row){
          row=await keepFrame(row,packet);onCheckpoint?.({...row});
        }
      }
      checkSignal(signal);
      if(out)await out.emit(format==='webm'?movieCluster(packet,i,fps):packet);
    }
    checkSignal(signal);
    const result=out?await out.finish(format==='webm'?'video/webm':'image/png'):{...row};
    progress(frames,frames,plan.clips.at(-1).last,plan.clips.at(-1).name,'Encoded');
    return result;
  }finally{
    if(output)output.width=output.height=1;
  }
}

