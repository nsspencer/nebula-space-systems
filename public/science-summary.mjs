// Compact read-only reductions. Callers enforce project access and freshness.
// Compare by exact row, never by nearest time, reordered axes or conversion.
import {validateDataset,datasetPages,scriptAxes} from './science-data.mjs';

const defaultBudget=32*1024*1024;
const counts=()=>({valid:0,missing:0,excluded:0});
const coverage=(n,total)=>total?n/total:null;
const numeric=field=>field.type==='number'||field.type==='time';
const quality=(flags,key)=>Object.hasOwn(flags,key)?flags[key]:'valid';
const utc=v=>v==null?null:typeof v==='string'?Date.parse(v):v;

function check(ok,code,message){
  if(!ok)throw Object.assign(Error(message),{code});
}
function workspace(maxBytes=defaultBudget){
  check(maxBytes===Infinity||Number.isSafeInteger(maxBytes)&&maxBytes>=0,'MEMORY','Choose a non-negative working byte allowance.');
  let used=0;
  return bytes=>{
    used+=bytes;
    check(Number.isSafeInteger(used)&&used<=maxBytes,'MEMORY','Summary needs an estimated '+used+
      ' working bytes. Choose fewer columns, smaller pages or a larger working allowance.');
    return Math.min(Number.MAX_SAFE_INTEGER,maxBytes-used);
  };
}
function select(files,columns){
  const [left,right]=files.map(file=>new Map(file.table.columns.map(c=>[c.id,c])));
  const ids=columns===undefined?[...left.keys()].filter(id=>left.get(id).type==='number'&&(!right||right.has(id))):columns;
  check(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'COMPARE_COLUMNS',
    'Select distinct column IDs. With no selection the summary needs numeric columns common to the inputs.');
  return ids.map(id=>{
    check(typeof id==='string'&&left.has(id)&&(!right||right.has(id)),'COMPARE_COLUMNS',
      'Choose column IDs present in every selected file. Check '+String(id)+'.');
    const {type,unit,frame=null}=left.get(id);
    if(right){
      const c=right.get(id);
      check(type===c.type,'COMPARE_TYPE',id+' has different types. Select fields of the same type.');
      check(unit===c.unit,'COMPARE_UNIT',id+' has different units ('+unit+' and '+c.unit+'). Convert to one unit before comparing.');
      check(frame===(c.frame??null),'COMPARE_FRAME',id+' has different frames. Transform both sides into the same frame first.');
    }
    return {id,type,unit,frame};
  });
}
function axisMetadata(file,charge,signal){
  if(!file.axes?.length)return [];
  // Numeric/time arrays are detached by the shared coordinate codec. Count
  // references before copying, even if every value is a short number.
  const left=charge(file.axes.reduce((n,axis)=>n+256+24*(axis.values?.length??0),0));
  const {axes}=scriptAxes(file,{signal,includeAxes:true,maxAxisBytes:left});
  return axes.map((axis,i)=>{
    const original=file.axes[i];
    return {...axis,id:typeof original==='string'?original:original.id??original.name};
  });
}
function coordinates(files,charge,signal){
  const [primary,other]=files;
  if(other){
    check(primary.kind===other.kind&&primary.shape.length===other.shape.length&&
      primary.shape.every((size,i)=>size===other.shape[i]),'COMPARE_SHAPE',
      'Dataset kinds or shapes differ. Reshape both outputs to the same ordered dimensions before comparing.');
    check(utc(primary.table.epoch)===utc(other.table.epoch),'COMPARE_TIME',
      'Epochs differ. Normalize both outputs to the same reference epoch before comparing.');
    check((primary.table.time??null)===(other.table.time??null),'COMPARE_TIME',
      'Alignment clocks differ. Select a common timestamp field for both outputs.');
  }
  const [axes,second]=files.map(file=>axisMetadata(file,charge,signal));
  if(other){
    check(axes.length===second.length,'COMPARE_AXES','Coordinate axes differ. Bind matching axes on both outputs.');
    for(const [i,a] of axes.entries()){
      const b=second[i],reason='Axis '+(i+1)+' differs. Put both outputs on the same ordered coordinates with matching units and frames.';
      check(a.id===b.id&&a.type===b.type&&a.unit===b.unit&&a.frame===b.frame&&
        a.values?.length===b.values?.length,'COMPARE_AXES',reason);
      for(let j=0;j<(a.values?.length??0);j++){
        if(!(j%1024))signal?.throwIfAborted();
        check(a.values[j]===b.values[j],a.type==='time'?'COMPARE_TIME':'COMPARE_AXES',reason);
      }
    }
  }
  const [clocks,otherClocks]=files.map(file=>new Map(file.table.columns.filter(c=>c.type==='time').map(c=>[c.id,c])));
  if(other){
    check(clocks.size===otherClocks.size&&[...clocks.keys()].every(key=>otherClocks.has(key)),
      'COMPARE_TIME','Time fields differ. Align the clocks and interval endpoints before comparing.');
    for(const [id,c] of clocks)check((c.frame??null)===(otherClocks.get(id).frame??null),
      'COMPARE_FRAME',id+' has different time frames. Choose a common time frame.');
  }
  const clock=primary.table.time??clocks.keys().next().value;
  const dimension=axes.findIndex(a=>a.type==='time'&&a.values),axis=axes[dimension];
  const stride=axis?primary.shape.slice(dimension+1).reduce((v,n)=>v*n,1):0;
  const id=clock??axis?.id;
  return {clocks:[...clocks.keys()],clock,axisTime:axis?i=>axis.values[Math.floor(i/stride)%axis.values.length]:null,
    time:id==null?null:{id,start:null,end:null,unit:'ms'}};
}

// Neumaier summation preserves cancellation in the signed mean. Normalize
// by a power of two before accumulating squares and centered sample variance.
function moments(deviation=true){
  let n=0,min=null,max=null,unit=0,sum=0,carry=0,absolute=0,squares=0,center=0,mean=0,m2=0;
  function add(x){
    const ax=Math.abs(x);
    if(ax&&(unit===0||ax/unit>=2)){
      const next=2**Math.min(1023,Math.floor(Math.log2(ax))),ratio=unit/next;
      sum*=ratio;carry*=ratio;absolute*=ratio;squares*=ratio*ratio;
      mean*=ratio;m2*=ratio*ratio;unit=next;
    }
    if(!n){min=max=center=x}
    else{min=Math.min(min,x);max=Math.max(max,x)}
    const scaled=x/(unit||1),s=sum+scaled;
    carry+=Math.abs(sum)>=Math.abs(scaled)?(sum-s)+scaled:(scaled-s)+sum;
    sum=s;absolute+=Math.abs(scaled);squares+=scaled*scaled;
    n++;
    if(deviation){
      const y=scaled-center/(unit||1),delta=y-mean;
      mean+=delta/n;
      m2+=delta*(y-mean);
    }
  }
  function result(){
    const data={min,max,mean:n?(sum+carry)/n*unit:null,sd:deviation&&n>1?Math.sqrt(Math.max(0,m2)/(n-1))*unit:null,
      rms:n?Math.sqrt(squares/n)*unit:null,mae:n?absolute/n*unit:null};
    for(const value of Object.values(data))check(value==null||Number.isFinite(value),'COMPARE_RANGE',
      'A summary metric exceeds floating-point range. Rescale the inputs to smaller magnitudes.');
    return data;
  }
  return {add,result};
}
function overview(field,total){
  const masks=counts(),stats=moments(),number=numeric(field);
  return {
    add(a,status){
      masks[status]++;
      if(number&&status==='valid')stats.add(a);
    },
    finish(){
      const {min,max,mean,sd,rms}=stats.result();
      return {...field,...masks,coverage:coverage(masks.valid,total),min,max,mean,sd,rms};
    }
  };
}
function differences(field,total){
  const left=counts(),right=counts(),stats=moments(false),number=numeric(field);
  let paired=0,changed=0,maskChanges=0,worst=null,maxAbs=null;
  return {
    add(a,status,b,other,row,time){
      left[status]++;right[other]++;
      if(status!==other)maskChanges++;
      if(status!=='valid'||other!=='valid')return;
      paired++;
      if(a!==b)changed++;
      if(!number)return;
      const delta=b-a,absolute=Math.abs(delta);
      if(!Number.isFinite(delta))check(false,'COMPARE_RANGE',field.id+' difference exceeds floating-point range. Rescale both inputs.');
      stats.add(delta);
      if(maxAbs===null||absolute>maxAbs){
        maxAbs=absolute;
        if(absolute)worst={row,time,left:a,right:b,delta};
      }
    },
    finish(){
      const {mean,mae,rms}=stats.result();
      return {...field,left,right,paired,coverage:coverage(paired,total),changed,maskChanges,bias:mean,mae,rmse:rms,maxAbs,worst};
    }
  };
}

// A cursor for each snapshot lets two independent page layouts share a
// contiguous range. Finish even an empty reader so it verifies the digest.
async function* spans(files,columns,signal){
  const streams=files.map(file=>datasetPages(file,{columns,signal}));
  const pages=streams.map(()=>null);
  try{
    let start=0;
    while(start<files[0].total){
      let end=files[0].total;
      for(const [i,stream] of streams.entries()){
        if(!pages[i]||pages[i].offset+pages[i].rows.length===start){
          pages[i]=null;
          pages[i]=(await stream.next()).value;
        }
        end=Math.min(end,pages[i].offset+pages[i].rows.length);
      }
      yield {start,end,pages};
      start=end;
    }
    for(const stream of streams)await stream.next();
  }finally{
    for(const stream of streams)await stream.return();
  }
}
function planMemory(files,width,charge){
  charge(1024+width*1536);
  for(const file of files){
    const schema=file.table.columns;
    let largest=0;
    for(const page of file.pages){
      // Decode one physical page per file. The codec checks every field,
      // including unselected text, before handing out projected columns.
      largest=Math.max(largest,page.bytes*6+page.count*(256+64*width));
    }
    charge(largest+schema.length*320+file.pages.length*128);
  }
}
async function reduce(files,{columns,signal,maxBytes}){
  signal?.throwIfAborted();
  const charge=workspace(maxBytes);
  for(const file of files)validateDataset(file,{deep:false,signal});
  const {kind,total,shape,table}=files[0],compare=files.length===2;
  const coords=coordinates(files,charge,signal);
  const fields=select(files,columns);
  const ids=[...new Set([...fields.map(c=>c.id),...coords.clocks])];
  planMemory(files,ids.length,charge);
  const time=coords.time,clock=ids.indexOf(coords.clock);
  const byId=new Map(ids.map((id,index)=>[id,index]));
  const clocks=coords.clocks.map(id=>({id,index:byId.get(id)}));
  const reducers=fields.map(c=>compare?differences(c,total):overview(c,total));
  for await(const {start,end,pages:[a,b]} of spans(files,ids,signal)){
    for(let row=start;row<end;row++){
      signal?.throwIfAborted();
      const la=row-a.offset,x=a.rows[la],xs=a.quality[la];
      const rb=b&&row-b.offset,y=b?.rows[rb],ys=b?.quality[rb];
      if(compare)for(const {id,index} of clocks){
        if(quality(xs,id)!=='valid'||quality(ys,id)!=='valid'||x[index]!==y[index])
          check(false,'COMPARE_TIME','Time field '+id+' differs or is unavailable at row '+row+'. Align to the same valid timestamps first.');
      }
      const at=clock<0?coords.axisTime?.(row)??null:quality(xs,coords.clock)==='valid'?x[clock]:null;
      if(at!==null){
        time.start=time.start===null?at:Math.min(time.start,at);
        time.end=time.end===null?at:Math.max(time.end,at);
      }
      for(let j=0;j<reducers.length;j++){
        const id=ids[j];
        reducers[j].add(x[j],quality(xs,id),y?.[j],compare?quality(ys,id):undefined,row,at);
      }
    }
  }
  return {version:1,kind,shape:[...shape],total,time,epoch:utc(table.epoch),columns:reducers.map(r=>r.finish())};
}

export async function summarizeOutput(file,options={}){
  return reduce([file],options);
}
export async function compareOutputs(left,right,options={}){
  return reduce([left,right],options);
}
