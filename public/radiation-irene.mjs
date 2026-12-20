// A deliberately narrow external-file reader. No model runs or arbitrary
// header code. See RADIATION-IRENE.md for the accepted native file subset.
import {satelliteRecord,stateAt,earthPosition} from './astro.mjs';
import {bindingFor,radiationTrajectoryId,spectrumId} from './radiation-pedigree.mjs';
const check=(ok,msg)=>{if(!ok)throw new Error('IRENE · '+msg);};
const numeric=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/;
function number(value,line){
  const n=Number(value);
  if(!numeric.test(value)||!Number.isFinite(n))check(false,'Invalid numeric field on line '+line+'.');
  return n;
}
const formats=[
  ['modifiedjuliandate','mjd',1],
  ['year,day_of_year.frac','year,ddd.frac',2],
  ['year,month,day,hour,minute,seconds','year,mon,day,hr,min,sec',6]
];
function seconds(v,count,line){
  const message='Invalid UTC timestamp on line '+line+'.';
  if(count===1){
    check(v[0]>=0&&v[0]<3e6,message);
    return (v[0]-40587)*86400;
  }
  const [y,m,d,h,min,s]=v;
  check(Number.isInteger(y)&&y>=1859&&y<=9999,message);
  if(count===2){
    const start=Date.UTC(y,0,1);
    check(m>=1&&m<1+(Date.UTC(y+1,0,1)-start)/86400000,message);
    return start/1000+(m-1)*86400;
  }
  check([m,d,h,min].every(Number.isInteger)&&m>=1&&m<=12&&d>=1&&d<=31&&
    h>=0&&h<24&&min>=0&&min<60&&s>=0&&s<60,message);
  const t=new Date(Date.UTC(y,m-1,d,h,min));
  check(t.getUTCDate()===d,message);
  return t.getTime()/1000+s;
}
function inspect(lines,species){
  function field(pattern,label){
    const matches=lines.map(l=>pattern.exec(l)).filter(Boolean);
    check(matches.length===1,'Expected one '+label+' header.');
    return matches[0][1].trim();
  }
  const model=field(/^Model type:\s*(.*)$/i,'model type').toUpperCase();
  const electron=species==='electron';
  check((electron&&model==='AE9')||(species==='proton'&&model==='AP9'),
    'Choose the matching AE9 electron or AP9 proton field.');
  const version=field(/^(?:Irene|Ae9Ap9) Software Version:\s*(\d+\.\d+\.\d+)$/i,'software version');
  const file=field(/^(?:Irene|Ae9Ap9) Model output file:\s*(.+)$/i,'output filename').split(/[\\/]/).at(-1);
  const nameModel=file.match(/\.(AE9|AP9)\.(?:CL)?output_/i);
  check(!nameModel||nameModel[1].toUpperCase()===model,'The output filename and model disagree.');
  if(lines.some(l=>/^Particle species:/i.test(l))){
    const speciesTag=field(/^Particle species:\s*(.*)$/i,'particle species');
    check((electron?/^(?:e-|electrons?)$/i:/^(?:p\+?|protons?)$/i).test(speciesTag),'Conflicting particle species.');
  }
  check(/^(1PtDiff|Differential|Diff)$/i.test(field(/^Flux type:\s*(.*)$/i,'flux type'))&&
    /^Omnidirectional$/i.test(field(/^Flux direction:\s*(.*)$/i,'flux direction')),
    'Export omnidirectional 1PtDiff spectra. Integral, band and pitch-angle products cannot be substituted.');
  check(/^comma$/i.test(field(/^Data Delimiter:\s*(.*)$/i,'data delimiter')),'Export comma-delimited data.');
  const levels=field(/^Energy levels\s*(.*)$/i,'energy levels').match(/^\((MeV|keV)\):\s*(.+)$/i);
  check(levels,'Energy levels must specify MeV or keV.');
  const unit=levels[1].toLowerCase(),scale=unit==='kev'?1000:1;
  const energies=levels[2].split(/\s+/).map(v=>number(v,'Energy levels')/scale);
  const [lo,hi]=electron?[.01,10]:[.1,1000];
  check(energies.length>=3&&energies.every((v,i)=>v>=lo&&v<=hi&&(!i||v>energies[i-1])),
    'Export at least three strictly increasing channels within '+lo+'–'+hi+' MeV. No channels are dropped on import.');
  const format=field(/^Time format:\s*(.*)$/i,'time format').toLowerCase().replace(/\s/g,'');
  const kind=formats.find(f=>f[0]===format);
  check(kind,'Use MJD, year and fractional day of year, or six UTC fields.');
  const columns=field(/^(datetime\(.*)$/i,'datetime column').toLowerCase().replace(/\s/g,'');
  const prefix='datetime('+kind[1]+'),';
  check(columns.startsWith(prefix),'Time format conflicts with the data columns.');
  const fields=columns.slice(prefix.length).split(',');
  const positions=fields.splice(0,3);
  check(['x','y','z'].every((c,i)=>positions[i]==='pos'+c+'(re)'||positions[i]==='pos'+c+'(km)')&&
    positions.every(p=>p.slice(4)===positions[0].slice(4)),'Expected Cartesian X, Y, Z positions in km or Earth radii.');
  const name=fields[0],flux=name==='flux';
  check(flux||name==='fluence','Only flux or accumulated fluence is supported.');
  const suffix=flux?'(#/cm^2/s/'+unit+')':'(#/cm^2/'+unit+')';
  check(fields.length===energies.length&&fields.at(-1)===name+suffix&&fields.slice(0,-1).every(f=>f===name),
    'Expected one '+name+' column per energy and matching '+suffix+' units on the final channel.');
  const tag=file.match(/_(mean|mc|pert|pctile)_(flux|fluenceFull|fluence)(?:_(\d+|agg_mean|(?:agg_pctile|conf_level)_\d+(?:\.\d+)?))?\.txt$/i);
  check(tag&&flux===(tag[2].toLowerCase()==='flux'),'Use an unmodified native output filename for raw flux or mission fluence.');
  const mode=tag[1].toLowerCase(),stat=tag[3]?.toLowerCase();
  check(mode==='mean'?!stat:!!stat,'Output mode or scenario is ambiguous.');
  if(stat&&/^(agg_pctile|conf_level)_/.test(stat))check(Number(stat.split('_').at(-1))<=100,'Invalid percentile.');
  check(!lines.some(s=>/^(?:accum\w*\s*(?:mode|interval)|accumulation)\s*:\s*(?!\s*(?:full|none|cumulative)\s*$)/i.test(s)),
    'Interval and averaged products cannot be combined as a mission spectrum.');
  if(flux){
    check(mode!=='pctile'&&(!stat||/^\d+$/.test(stat)||stat==='agg_mean'),
      'Percentile flux cannot establish a mission percentile. Export mean flux, one scenario, or cumulative fluence.');
  }else{
    check(mode!=='pctile','Use cumulative mission fluence for a scenario or a fluence aggregate.');
    check(tag[2].toLowerCase()==='fluencefull'||/^1\.20\./.test(version)||
      lines.some(s=>/^accum\w*\s*mode:\s*(full|cumulative)$/i.test(s)),
      'Ambiguous accumulation window. Export the Full mission fluence product.');
  }
  const frame=lines.find(l=>/^Coordinate system:/i.test(l))?.toLowerCase().replace(/\s/g,'')??'';
  const run=file.match(/^(OF_\d+_\d{8}T\d{9}Z_\d{8}T\d{9}Z_\d+ms(?:_[a-f0-9]{20})?)\./i)?.[1];
  check(run||!/^OF_\d+_/i.test(file),'Malformed Studio orbit filename. Use an unmodified native output.');
  return {model,version,energies,scale,flux,timeCount:kind[2],output:tag[0].slice(1,-4),frame,units:positions[0],run};
}

// Retain only the preceding row and per-channel Kahan sums, even for
// multi-year flux histories. Terminal cumulative fluence is used exactly once.
function parser(species,observe){
  let meta,first,last,row,totals,correction,n=0,numberRows=0;
  // Streaming consistency check for paired outputs. Include every timestamp
  // and position, not only endpoints. This fingerprint is not authentication.
  const doubles=new Float64Array(4),words=new Uint32Array(doubles.buffer);
  let h1=0x811c9dc5,h2=0x7f4a7c15;
  let tail='';
  const header=[];
  function consume(raw){
    const line=raw.trim();n++;
    if(!line)return;
    if(line.startsWith('#')){
      check(!meta,'Unexpected header after data on line '+n+'.');
      header.push(line.slice(1).trim());return;
    }
    if(!meta){
      meta=inspect(header,species);
      header.length=0;
      totals=new Float64Array(meta.energies.length);
      correction=new Float64Array(totals.length);
    }
    const fields=line.split(',').map(f=>number(f.trim(),n)),offset=meta.timeCount+3;
    check(fields.length===offset+totals.length,'Column count mismatch on line '+n+'.');
    const t=seconds(fields,meta.timeCount,n);
    if(!row)first=t;else check(t>last,'Timestamps must increase on line '+n+'.');
    doubles[0]=t;
    for(let j=1;j<=3;j++)doubles[j]=fields[meta.timeCount+j-1];
    observe?.(meta,doubles);
    for(const u of words){h1=Math.imul(h1^u,16777619);h2=Math.imul(h2^u,0x85ebca6b);}
    for(let j=0;j<totals.length;j++){
      const v=fields[offset+j];
      if(v<0)check(false,'Negative spectrum or fill value on line '+n+'.');
      if(meta.flux){
        if(!row)continue;
        const delta=(row[offset+j]/2+v/2)*(t-last)-correction[j];
        const next=totals[j]+delta;
        correction[j]=(next-totals[j])-delta;
        totals[j]=next;
      }else{
        if(v<totals[j])check(false,'Fluence decreases or resets on line '+n+'. Export a cumulative mission spectrum.');
        totals[j]=v;
      }
    }
    last=t;row=fields;numberRows++;
  }
  function push(chunk){
    let start=0,end;
    while((end=chunk.indexOf('\n',start))!==-1){
      consume(tail+chunk.slice(start,end));
      tail='';
      start=end+1;
    }
    tail+=chunk.slice(start);
  }
  function finish(){
    if(tail)consume(tail);
    check(meta,'The file contains no data.');
    check(!meta.flux||numberRows>1,'Flux requires at least two timestamps for time integration.');
    const csv=meta.energies.map((e,i)=>{
      const value=totals[i]*meta.scale;
      check(Number.isFinite(value),'Spectrum overflow. Check units.');
      return e+','+value;
    }).join('\n');
    const method=meta.flux?'trapezoidal flux integral':'terminal fluence';
    const span=numberRows>1?' · '+Number((last-first).toPrecision(10))+' s sampled':'';
    const track=[meta.version,meta.output,meta.frame,meta.units,meta.run,numberRows,first,last,h1,h2];
    return {csv,source:meta.model+' v'+meta.version+' · '+meta.output+' · '+method+span,
      track:JSON.stringify(track),first,last,run:meta.run};
  }
  return {push,finish};
}

export function readIrene(text,species){
  check(typeof text==='string'&&text.length,'Choose an uncompressed AE9 or AP9 text file.');
  const input=parser(species);
  input.push(text);
  return input.finish();
}

export async function readIrenePair(files,signal,observe){
  check(files?.length===2,'Select one AE9 and one AP9 output file together.');
  const data={};
  for(const file of files){
    const tag=(await file.slice(0,16384).text()).match(/^\s*#\s*Model type:\s*(AE9|AP9)\s*$/im);
    check(tag,'Missing AE9 or AP9 model header.');
    const species=tag[1].toUpperCase()==='AE9'?'electron':'proton';
    check(!data[species],'Select one file of each species.');
    data[species]=await readIreneFile(file,species,signal,species==='electron'?observe:undefined);
  }
  const {electron:e,proton:p}=data;
  check(e.track===p.track,'Outputs differ in version, statistic, run, timestamps or trajectory. Export both from the same mission.');
  let start=Math.round(e.first*1000),end=Math.round(e.last*1000);
  if(e.run){
    // The full fluence product can contain only a final sample. For an
    // exported trajectory use the dates in the matched original filenames.
    const parse=s=>Date.parse(s.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z$/i,'$1-$2-$3T$4:$5:$6.$7Z'));
    const [, ,from,to]=e.run.split('_');
    const a=parse(from),b=parse(to);
    check(b>a&&Math.abs(end-b)<=1000&&start>=a-1000,'Output timestamps conflict with the exported trajectory.');
    start=a;end=b;
  }
  const period=new Date(start).toISOString()+' – '+new Date(end).toISOString();
  return {electron:e.csv,proton:p.csv,source:e.source+' + '+p.source+' · '+period,
    id:e.run?.split('_')[1],seconds:(end-start)/1000,...(observe?{start,end}:{})};
}

// Pair consistency is necessary but insufficient. Also check each GEO
// position against the selected trajectory. An older Full file can contain
// just one terminal coordinate, so explicitly disclose that limitation.
export async function bindIrenePair(files,record,library,signal,toleranceKm=.1){
  let orbit,count=0,maxErrorKm=0,product,version,matchedName=false;
  const trajectory=radiationTrajectoryId(record);
  const pair=await readIrenePair(files,signal,(meta,[t,x,y,z])=>{
    if(!meta.run)return;
    if(!orbit){
      const [,id,,,,digest]=meta.run.split('_');
      check(id===record[0],'These files were prepared for spacecraft '+id+'. Select the matching spacecraft.');
      check(!digest||trajectory.startsWith(digest),'The trajectory fingerprint differs from the selected spacecraft. Regenerate both model products.');
      check(meta.units==='posx(km)'&&/^coordinatesystem:geo(?:cartesian|$)/.test(meta.frame),'Expected GEO Cartesian km for the exported orbit.');
      if(meta.flux){
        const stamp=meta.run.split('_')[2];
        const epoch=Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z$/i,'$1-$2-$3T$4:$5:$6.$7Z'));
        check(Math.abs(t*1000-epoch)<=1000,'Flux history omits the beginning of the exported trajectory.');
      }
      orbit=satelliteRecord(record,library);matchedName=!!digest;version=meta.version;product=meta.output;
    }
    const time=Math.round(t*1000),state=stateAt(orbit,time,library);
    check(state?.position,'Missing trajectory state at '+new Date(time).toISOString()+'.');
    const q=earthPosition(orbit,state.position,time,library);
    const error=Math.hypot(x-q.x,y-q.y,z-q.z);
    check(error<=toleranceKm,'Trajectory mismatch at '+new Date(time).toISOString()+' · '+error.toPrecision(5)+' km, allowed '+toleranceKm+' km.');
    maxErrorKm=Math.max(maxErrorKm,error);count++;
  });
  if(pair.id)pair.binding=bindingFor({id:pair.id,start:pair.start,end:pair.end,
    trajectory,spectra:spectrumId(pair),count,maxErrorKm,toleranceKm,version,product,matchedName});
  return pair;
}

// Read a File or Blob inside a worker with bounded memory. UTF-8 sequences,
// CRLF pairs, headers, and exponents can all cross byte chunk boundaries.
export async function readIreneFile(file,species,signal,observe){
  check(typeof file?.stream==='function','Choose an uncompressed AE9 or AP9 text file.');
  const input=parser(species,observe);
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const reader=file.stream().getReader();
  try{
    while(true){
      const {done,value}=await reader.read();
      signal?.throwIfAborted();
      if(done)break;
      input.push(decoder.decode(value,{stream:true}));
    }
    input.push(decoder.decode());
    return input.finish();
  }catch(error){
    // Stop reading immediately on format errors. Keep the original line number.
    try{await reader.cancel();}catch{}
    throw error;
  }finally{
    reader.releaseLock();
  }
}
