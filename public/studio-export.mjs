// An export has its own order, precision and selection. Never sort, mutate
// or round the data held by the chart, editor or calculation worker.
import {conversions} from './studio-chart.mjs';
import {metadataLine} from './run-manifest.mjs';
let publisher;
export function setPublisher(get){publisher=get;}
const dataTypes={csv:'text/csv',tsv:'text/tab-separated-values',txt:'text/plain',json:'application/json',html:'text/html'};
const textTypes=['csv','tsv','txt'];
const check=(value,message)=>{if(!value)throw Error(message);};
const validDate=value=>value instanceof Date?value.getTime():typeof value==='string'&&
  /^\d{4}-\d{2}-\d{2}[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?$/i.test(value)?
  Date.parse(value.replace(' ','T')+(/(?:Z|[+-]\d\d:?\d\d)$/i.test(value)?'':'Z')):NaN;
const missing=v=>v==null||typeof v==='number'&&!Number.isFinite(v)||v instanceof Date&&!Number.isFinite(+v);
const asText=v=>missing(v)?'':v instanceof Date?v.toISOString():typeof v==='object'?JSON.stringify(v):String(v);
const html=v=>asText(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const safeName=v=>String(v||'studio').replace(/\.(csv|tsv|txt|json|html?|png|svg)$/i,'')
  .replace(/[\u0000-\u001f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g,'-').trim().slice(0,155).replace(/[. ]+$/,'')||'studio';
const countText=n=>n.toLocaleString('en-US');
function integer(value,min,max,fallback,label){
  const n=value===''||value==null?fallback:Number(value);
  check(Number.isSafeInteger(n)&&n>=min&&n<=max,label+' must be a whole number from '+min+' to '+max+'.');
  return n;
}
function dataset(rows){
  if(typeof rows==='function')rows=rows();
  if(Array.isArray(rows))rows={header:rows[0],count:rows.length-1,rowAt:arrayReader(rows)};
  check(rows&&Array.isArray(rows.header)&&rows.header.length&&Number.isSafeInteger(rows.count)&&rows.count>=0&&typeof rows.rowAt==='function',
    'No table is available for this view.');
  return rows;
}
function arrayReader(rows){return i=>rows[i+1];}
function typed(v){
  if(missing(v)||v==='')return null;
  const t=validDate(v);
  if(Number.isFinite(t))return t;
  if(typeof v==='number'||typeof v==='boolean'||typeof v==='string'&&v.trim()&&Number.isFinite(+v))return +v;
  return asText(v).toLowerCase();
}
function compare(a,b){
  if(a===b)return 0;
  if(typeof a===typeof b)return a<b?-1:1;
  return typeof a==='number'?-1:1;
}
function range(rows,s,columns){
  const end=Math.max(1,rows.count);
  const first=integer(s.first,1,end,1,'First row'),last=integer(s.last,1,end,end,'Last row');
  const stride=integer(s.stride,1,Number.MAX_SAFE_INTEGER,1,'Sample stride');
  check(first<=last,'Last row must follow the first row.');
  const field=integer(s.field,0,rows.header.length-1,0,'Filter column');
  const start=first-1,stop=Math.min(rows.count,last);
  const term=String(s.contains??'').toLowerCase();
  const low=typed(s.low),high=typed(s.high),sort=s.sort==='asc'?1:s.sort==='desc'?-1:0;
  const bound=low!==null||high!==null;
  if(low!==null&&high!==null)check(compare(low,high)<=0,'Maximum must be at least the minimum.');
  if(!bound&&!term&&!sort&&!s.complete){
    return {count:Math.ceil((stop-start)/stride),index:i=>start+stride*i};
  }
  const indices=[],keys=sort?new Map():null;
  for(let i=start;i<stop;i++){
    const row=rows.rowAt(i);
    if(s.complete&&columns.some(k=>missing(row[k])||row[k]===''))continue;
    const value=row[field];
    if(term&&!asText(value).toLowerCase().includes(term))continue;
    const key=typed(value);
    if(bound&&(key===null||low!==null&&(typeof low!==typeof key||compare(key,low)<0)||
        high!==null&&(typeof high!==typeof key||compare(key,high)>0)))continue;
    indices.push(i);
    keys?.set(i,key);
  }
  if(sort)indices.sort((i,j)=>{
    const a=keys.get(i),b=keys.get(j);
    return a===null?(b===null?0:1):b===null?-1:sort*compare(a,b);
  });
  return {count:Math.ceil(indices.length/stride),index:i=>indices[i*stride]};
}
// Use the same factors as the Workbench chart. Add reverse linear
// conversions for quantities supplied by a preformatted report.
const linearUnits=[
  {Hz:1,kHz:1e3,MHz:1e6,GHz:1e9},{m:1,km:1000,mi:1609.344},
  {'m/s':1,'km/s':1000,'km/h':1/3.6},{ns:1e-9,'µs':1e-6,ms:.001,s:1,min:60,h:3600},
  {fraction:1,'%':.01},{'bit/s':1,'kbit/s':1e3,'Mbit/s':1e6,'Gbit/s':1e9,'MB/s':8e6},
  {W:1,mW:.001,kW:1000},{Wh:1,kWh:1000,J:1/3600},{MB:1,GB:1e3,kB:.001}
];
const conversionMap=new Map(Object.entries(conversions));
for(const group of linearUnits)for(const [unit,base] of Object.entries(group)){
  const factors=Object.fromEntries(Object.entries(group).map(([target,relative])=>[target,base/relative]));
  conversionMap.set(unit,{...factors,...conversionMap.get(unit)});
}
const alias=new Map([['us','µs'],['μs','µs'],['deg','°'],['Mbps','Mbit/s'],['kbps','kbit/s']]);
const canonical=u=>alias.get(u)??u;
function sourceUnit(label,unit){
  const match=String(label).match(/(?:[\s_·]+|\s*[\[(])([^\s_()[\]]+)[\])]?$/);
  const parsed=canonical(match?.[1]);
  const from=canonical(unit)||parsed;
  const embedded=parsed===from&&(unit||conversionMap.has(from));
  return {from,choices:conversionMap.get(from),base:embedded?label.slice(0,match.index).trim():label,embedded};
}
function customTime(t,pattern){
  const stamp=new Date(t),iso=stamp.toISOString();
  const doy=String(1+Math.floor((t-Date.parse(iso.slice(0,4)+'-01-01T00:00:00Z'))/86400000)).padStart(3,'0');
  const parts={YYYY:iso.slice(0,4),MM:iso.slice(5,7),DD:iso.slice(8,10),DOY:doy,hh:iso.slice(11,13),
    mm:iso.slice(14,16),ss:iso.slice(17,19),SSS:iso.slice(20,23)};
  return pattern.replace(/YYYY|MM|DD|DOY|hh|mm|ss|SSS/g,token=>parts[token]);
}
function columnFormat(rows,i,s){
  const chosen=s.perColumn?.[i]??{},from=sourceUnit(String(rows.header[i]),s.units?.[i]);
  const target=chosen.unit;
  check(!target||Object.hasOwn(from.choices??{},target),'Check the unit conversion for '+rows.header[i]+'.');
  const convert=target?from.choices[target]:1;
  let label=String(s.labels?.[i]??rows.header[i]??'').trim()||'Column '+(i+1);
  const unit=target||s.units?.[i];
  if(unit){
    const parsed=sourceUnit(label,s.units?.[i]);
    if(parsed.embedded)label=parsed.base;
    if(s.showUnits!==false)label+=' ('+unit+')';
  }
  const places=chosen.notation==='exact'?null:chosen.precision===''||chosen.precision==null?s.precision:chosen.precision;
  const digits=places==null||places===''?(chosen.notation==='fixed'?6:null):integer(places,0,20,0,'Precision');
  const sci=chosen.notation==='scientific';
  const fallback=s.missing==null||s.missing===''?null:String(s.missing);
  const json=s.format==='json',locale=!json&&(s.decimal===','||s.grouping);
  const dot=s.decimal===','?',':'.';
  const grouping=s.grouping==='space'?'\u00a0':s.grouping==='auto'?(dot===','?'.':','):'';
  const stampMode=chosen.time||s.time;
  if(stampMode==='custom')check(typeof s.pattern==='string'&&s.pattern.trim(),'Enter a timestamp pattern.');
  const epoch=stampMode==='elapsed'?validDate(s.epoch):null;
  if(stampMode==='elapsed')check(Number.isFinite(epoch),'Enter a valid UTC epoch for elapsed seconds.');
  function number(n,stamp=false){
    if(!Number.isFinite(n))return fallback;
    const formatted=stamp?n:sci?n.toExponential(digits??undefined):digits===null?n:n.toFixed(digits);
    if(json)return Number(formatted);
    if(!locale)return formatted;
    const [main,power]=String(formatted).split('e'),[whole,frac]=main.split('.');
    const integer=grouping&&!stamp?whole.replace(/\B(?=(\d{3})+(?!\d))/g,grouping):whole;
    return integer+(frac==null?'':dot+frac)+(power==null?'':'e'+power);
  }
  function cell(value){
    if(missing(value))return fallback;
    if(s.parseNumbers&&typeof value==='string'&&/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())){
      const n=Number(value);
      if(Number.isFinite(n)&&(!Number.isInteger(n)||Number.isSafeInteger(n)))value=n;
    }
    const numericEpoch=s.timeColumns?.[i]&&typeof value==='number';
    if(stampMode&&stampMode!=='original'){
      const t=numericEpoch?value:validDate(value);
      if(Number.isFinite(t)){
        if(stampMode==='seconds')return number(t/1000,true);
        if(stampMode==='ms')return t;
        if(stampMode==='elapsed')return number((t-epoch)/1000,true);
        if(stampMode==='custom')return customTime(t,s.pattern);
        const iso=new Date(t).toISOString();
        return stampMode==='utc'?iso.replace('T',' ').slice(0,-1):iso;
      }
    }
    if(numericEpoch)return number(value,true);
    if(typeof value==='number')return number(typeof convert==='function'?convert(value):value*convert);
    if(target&&value!=='')throw Error('Only numeric values can be converted in '+rows.header[i]+'.');
    return value instanceof Date?value.toISOString():value;
  }
  return {cell,label};
}
function quote(value,separator,guard){
  if(value==null)return '';
  let str=asText(value);
  // Formatting a numeric negative value must not turn it into spreadsheet text.
  if(guard&&typeof value!=='number'&&/^[\s\uFEFF]*[=+@\-＝＋＠－]/u.test(str)&&
      !/^[+-](?:[\d.,\u00a0]*\d[\d.,\u00a0]*)(?:e[+-]?\d+)?$/i.test(str))str="'"+str;
  return str.includes(separator)||/["\r\n\t]|^\s|\s$/.test(str)?'"'+str.replaceAll('"','""')+'"':str;
}
// Rows can be a lazily evaluated waterfall or a conventional header + body.
export function exportPlan(input,settings={}){
  const rows=dataset(input),s={format:'csv',header:true,guard:true,...settings};
  check(Object.hasOwn(dataTypes,s.format),'Select a data format.');
  const columns=s.columns??rows.header.map((_,i)=>i);
  check(Array.isArray(columns)&&columns.length,'Select at least one column.');
  check(new Set(columns).size===columns.length&&columns.every(i=>Number.isInteger(i)&&i>=0&&i<rows.header.length),'Invalid column order.');
  const specs=columns.map(i=>columnFormat(rows,i,s));
  const labels=specs.map(spec=>spec.label);
  if(s.format==='json'&&s.header)check(new Set(labels).size===labels.length,'Give each JSON field a unique name or turn off headings to use arrays.');
  const selected=range(rows,s,columns);
  const separator=s.format==='tsv'?'\t':s.format==='txt'?' | ':s.delimiter??',';
  check([',',';','\t','|',' | '].includes(separator),'Choose a supported separator.');
  const end=s.lineEnding==='lf'?'\n':'\r\n';
  const values=(i,max=columns.length)=>{
    const source=rows.rowAt(selected.index(i)),out=[];
    for(let j=0;j<Math.min(max,columns.length);j++)out.push(specs[j].cell(source[columns[j]]));
    return out;
  };
  const metadata=s.includeMeta&&s.metadata;
  function* records(){
    if(s.format==='json'){
      if(metadata)yield '{"metadata":'+JSON.stringify(s.metadata)+',"columns":'+JSON.stringify(labels)+',"rows":';
      yield '[';
      for(let i=0;i<selected.count;i++){
        const cells=values(i);
        const item=s.header?Object.fromEntries(labels.map((name,j)=>[name,cells[j]])):cells;
        yield (i?',\n':'\n')+JSON.stringify(item);
      }
      yield '\n]'+(metadata?'}':'')+'\n';
    }else if(s.format==='html'){
      const title=html(s.title||'Studio data');
      yield '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title>'+
        '<style>body{font:14px system-ui;color:#112438;margin:2rem}h1{font:32px Georgia}pre{white-space:pre-wrap}table{border-collapse:collapse;font:13px monospace}tr:nth-child(even){background:#f0f6f8}th{background:#112438;color:white;position:sticky;top:0}td,th{white-space:pre;padding:6px 10px;text-align:left;border:1px solid #bbced6}</style><h1>'+title+'</h1>'+
        (metadata?'<pre>'+html(JSON.stringify(metadata,null,2))+'</pre>':'')+'<table>';
      if(s.header)yield '<thead><tr>'+labels.map(v=>'<th scope="col">'+html(v)+'</th>').join('')+'</tr></thead>';
      yield '<tbody>\n';
      for(let i=0;i<selected.count;i++)yield '<tr>'+values(i).map(v=>'<td>'+html(v)+'</td>').join('')+'</tr>\n';
      yield '</tbody></table></html>\n';
    }else{
      const line=cells=>cells.map(v=>quote(v,separator,s.guard)).join(separator)+end;
      if(s.bom)yield '\uFEFF';
      if(metadata)yield metadataLine(metadata)+end;
      if(s.header)yield line(labels);
      for(let i=0;i<selected.count;i++)yield line(values(i));
    }
  }
  return {count:selected.count,labels,values,records,type:dataTypes[s.format]+';charset=utf-8'};
}
export function serializeExport(rows,settings){
  return Array.from(exportPlan(rows,settings).records()).join('');
}

// Freeze the visual before opening the modal. Rendering and seeking in the
// parent window must not change the image between preview and download.
function snapshot(element){
  if(!element)return null;
  const svg=element.localName==='svg';
  if(!svg&&element.localName!=='canvas')return null;
  let width,height,visual;
  if(svg){
    const box=element.viewBox.baseVal,rect=element.getBoundingClientRect();
    width=Math.max(1,Math.round(rect.width||box.width||element.width.baseVal.value||800));
    height=Math.max(1,Math.round(rect.height||box.height||element.height.baseVal.value||440));
    visual=element.cloneNode(true);
    const src=[element,...element.querySelectorAll('*')],dst=[visual,...visual.querySelectorAll('*')];
    const styleKeys='color fill fill-opacity fill-rule stroke stroke-opacity stroke-width stroke-linejoin stroke-linecap stroke-dasharray stroke-dashoffset opacity visibility display text-anchor dominant-baseline font-family font-size font-weight font-style letter-spacing paint-order vector-effect'.split(' ');
    for(let i=0;i<src.length;i++){
      const source=src[i],copy=dst[i];
      const styles=getComputedStyle(source);
      for(const attribute of [...copy.attributes]){
        if(/^(?:on|style$|class$)/i.test(attribute.name)||
           /href$/i.test(attribute.name)&&!attribute.value.startsWith('#')||
           /url\s*\(/i.test(attribute.value)&&!/^url\(#[\w.-]+\)$/.test(attribute.value))copy.removeAttribute(attribute.name);
      }
      for(const key of styleKeys){
        let value=styles.getPropertyValue(key);
        if(value.includes('url(')){
          const local=value.match(/#([\w.-]+)["']?\)/);
          value=local?'url(#'+local[1]+')':'none';
        }
        if(value)copy.style.setProperty(key,value);
      }
    }
    for(const n of visual.querySelectorAll('script,style,foreignObject,iframe,image,animate,animateMotion,animateTransform,set,audio,video'))n.remove();
    visual.setAttribute('width',width);
    visual.setAttribute('height',height);
    if(!box.width||!box.height)visual.setAttribute('viewBox','0 0 '+width+' '+height);
  }else{
    width=element.width;height=element.height;
    check(width&&height&&width*height<=33554432,'This image exceeds the export size limit.');
    visual=document.createElement('canvas');visual.width=width;visual.height=height;
    visual.getContext('2d').drawImage(element,0,0);
  }
  return {visual,svg,width,height};
}
const backgrounds={dark:'#091726',white:'#ffffff',transparent:'transparent'};
function svgData(image,bg){
  const svg=image.visual.cloneNode(true);
  if(bg!=='transparent'){
    const bounds=svg.viewBox.baseVal,rect=document.createElementNS(svg.namespaceURI,'rect');
    for(const [key,value] of Object.entries({x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height,fill:bg,'data-export-bg':'1'}))
      rect.setAttribute(key,value);
    svg.prepend(rect);
  }
  return new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'});
}
async function imageBlob(image,format,bg,scale){
  if(format==='svg')return svgData(image,bg);
  const w=image.width*scale,h=image.height*scale;
  check(w<=16384&&h<=16384&&w*h<=33554432,'Choose a smaller output scale.');
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
  if(image.svg){
    const url=URL.createObjectURL(svgData(image,'transparent'));
    try{
      const source=new Image();source.src=url;
      await source.decode();
      ctx.drawImage(source,0,0,w,h);
    }finally{URL.revokeObjectURL(url);}
  }else ctx.drawImage(image.visual,0,0,w,h);
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not render this image.')),'image/png'));
}
async function dataBlob(plan,active){
  // Keep encoded chunks bounded. Yield for painting and cancellation on
  // large exports, leaving only a small JS string buffer in addition to Blob.
  const parts=[];
  let text='',last=performance.now();
  for(const record of plan.records()){
    text+=record;
    if(text.length<262144)continue;
    parts.push(new Blob([text]));text='';
    if(performance.now()-last>45){
      active(parts.length);
      await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    }
  }
  parts.push(text);
  return new Blob(parts,{type:plan.type});
}
function download(blob,name){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
async function copy(blob,dialog){
  if(blob.type==='image/png'){
    check(navigator.clipboard?.write&&window.ClipboardItem,'Image copy needs a secure browser context. Use Download here.');
    return navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
  }
  if(blob.size>=16000000)check(confirm('This table is '+(blob.size/1e6).toFixed(1)+
    ' MB. Copying can require several times that memory and may exceed your clipboard capacity. Continue?'),
    'Copy cancelled. You can download the whole table instead.');
  const text=await blob.text();
  if(navigator.clipboard?.writeText)try{await navigator.clipboard.writeText(text);return;}catch{}
  // LAN HTTP pages usually lack navigator.clipboard. Keep temporary
  // selection inside this modal so it is focusable on those pages too.
  const previous=document.activeElement;
  const field=el(dialog,'textarea','','se-copy-buffer');
  try{
    field.readOnly=true;field.value=text;field.focus();field.select();
    check(document.execCommand('copy'),'Clipboard unavailable here. Choose Download.');
  }finally{field.remove();previous?.focus({preventScroll:true});}
}
function el(host,tag,text='',cls=''){
  const node=document.createElement(tag);node.textContent=text;
  if(cls)node.className=cls;
  host.append(node);return node;
}
function button(host,label,onClick,cls=''){
  const b=el(host,'button',label,cls);
  b.type='button';b.onclick=onClick;
  return b;
}
function setChoices(select,values){
  select.replaceChildren();
  for(const [value,label] of Object.entries(values))select.add(new Option(label,value));
}
function field(host,name,caption,kind='text',value='',attrs={}){
  const check=kind==='checkbox',list=typeof kind==='object';
  const label=el(host,'label',check?'':caption,check?'se-check':'');
  const n=el(label,list?'select':'input');
  n.name=name;
  if(list)setChoices(n,kind);
  else n.type=kind;
  if(check){n.checked=!!value;el(label,'span',caption);}
  else n.value=value;
  Object.assign(n,attrs);return n;
}
function group(host,title,open=false){
  const box=el(host,'details');box.open=open;
  el(box,'summary',title);return box;
}
const formats={csv:'CSV',tsv:'TSV',json:'JSON',html:'HTML table',txt:'Text table',png:'PNG image',svg:'SVG vector'};
const storageKey='orbital-field.export-presets.v1';
function loadPresets(){
  try{
    const stored=JSON.parse(localStorage.getItem(storageKey));
    if(Array.isArray(stored))return stored.filter(v=>v&&typeof v.name==='string'&&v.options);
  }catch{}
  return [];
}
function savePresets(items){
  try{localStorage.setItem(storageKey,JSON.stringify(items));}
  catch{throw Error('Browser storage is unavailable or full. You can still export this file.');}
}

// The values and their metadata describe the instant the export is opened.
// Some standalone panels supply an immutable studyRun without a live graph.
// Treat that as a snapshot, never an implicit assertion of current settings.
export function captureExportMetadata(metadata){
  if(!metadata?.run)return metadata;
  const {run,...rest}=metadata;
  const {inputs,...descriptor}=run;
  const copy=structuredClone({...rest,run:descriptor});
  if(inputs!==undefined)copy.run.inputs=typeof inputs==='string'?inputs:structuredClone(inputs);
  if(!run.revision){
    copy.run.state='unavailable';copy.run.revision='unknown';
  }else if(!['current','frozen','stale','unavailable'].includes(run.state)){
    copy.run.state='frozen';
  }
  return copy;
}

export function openExport({title='Studio data',filename='studio',rows,visual,metadata,units,format,frames,qualityAt}={}){
  metadata=captureExportMetadata(metadata);
  const old=document.getElementById('studio-export');
  if(old){old.close();old.remove();}
  const dialog=el(document.body,'dialog');dialog.id='studio-export';
  dialog.setAttribute('aria-labelledby','se-label');
  const head=el(dialog,'header');
  const caption=el(head,'div');
  el(caption,'h2','Export','').id='se-label';
  const runInfo=metadata?.run;
  const subtitle=el(caption,'p',runInfo?runInfo.state+' · rev '+runInfo.revision+' · '+title:title);
  subtitle.title=title;
  button(head,'Close',()=>dialog.close()).id='se-close';
  const body=el(dialog,'div','','se-body');
  const foot=el(dialog,'footer');
  const status=el(foot,'div','','se-feedback');
  status.setAttribute('role','status');
  const note=(text='',bad=false)=>{status.textContent=text;status.classList.toggle('se-error',bad);};
  let data,image,rowsError='',imageError='',timer;
  dialog.addEventListener('close',()=>{clearTimeout(timer);dialog.remove();},{once:true});
  dialog.onkeydown=e=>e.stopPropagation();
  dialog.showModal();
  if(rows)try{data=dataset(rows);}catch(e){rowsError=e.message;}
  if(visual)try{image=snapshot(visual);}catch(e){imageError=e.message;}
  if(!data&&!image){
    el(body,'p',rowsError||imageError||'No data or visual to export.','se-error');
    return dialog;
  }
  const available=Object.fromEntries(Object.entries(formats).filter(([key])=>
    key==='svg'?image?.svg:key==='png'?!!image:!!data));
  const pane=el(body,'div','','se-options'),right=el(body,'div','','se-right');
  const header=data?.header.map((v,i)=>String(v??'').trim()||'Column '+(i+1))??[];
  const all=header.map((_,i)=>i);
  let order=[...all],selected=new Set(all),labels=[...header],page=0,perColumn={},opened=-1;
  const options=el(pane,'div','','se-file');
  const fmt=field(options,'format','Format',available,Object.hasOwn(available,format)?format:Object.keys(available)[0]);
  const name=field(options,'filename','Filename','text',safeName(filename),{maxLength:155});
  const extension=el(name.parentElement,'span','','se-suffix');
  const presetBar=el(pane,'div','','se-preset');
  const preset=field(presetBar,'preset','Browser preset',{original:'Default settings'},'original');
  button(presetBar,'Save…',()=>{saveBox.hidden=!saveBox.hidden;if(!saveBox.hidden)saveName.focus();});
  const remove=button(presetBar,'Delete',()=>changePreset(false));
  const saveBox=el(pane,'div','','se-save');saveBox.hidden=true;
  const saveName=field(saveBox,'presetName','Preset name','text','',{maxLength:55});
  button(saveBox,'Save preset',()=>changePreset(true));
  el(saveBox,'p','Saves format and column layout in this browser. Filenames, row filters and data are excluded.');
  const errors=[rowsError,imageError].filter(Boolean);
  if(errors.length)el(pane,'p',errors.join(' '),'se-error');
  const layout=el(pane,'div');
  const formatBox=group(layout,'Values & headings',true);
  const num=el(formatBox,'div','','se-grid');
  const precision=field(num,'precision','Decimal places','number','',{min:0,max:20,step:1,placeholder:'Full precision'});
  const missingValue=field(num,'missing','Missing value','text','',{placeholder:'Blank',maxLength:80});
  const time=field(formatBox,'time','Timestamps',{original:'As supplied',iso:'ISO 8601 · UTC',utc:'UTC · YYYY-MM-DD hh:mm:ss.sss',
    seconds:'Unix seconds',ms:'Unix milliseconds',elapsed:'Seconds from epoch',custom:'Custom UTC format'},'original');
  const stamp=field(formatBox,'pattern','UTC format','text','YYYY-DOY hh:mm:ss.SSS',{maxLength:80});
  const syntax=el(formatBox,'p','Tokens · YYYY MM DD DOY hh mm ss SSS');
  const epoch=field(formatBox,'epoch','Reference epoch · UTC','datetime-local','',{step:'.001'});
  if(data?.count){
    for(const v of data.rowAt(0)){
      const t=validDate(v);
      if(Number.isFinite(t)){epoch.value=new Date(t).toISOString().slice(0,-1);break;}
    }
  }
  const regional=el(formatBox,'div','','se-grid');
  const decimal=field(regional,'decimal','Decimal mark',{'.':'Period · 1.23',',':'Comma · 1,23'},'.');
  const grouping=field(regional,'grouping','Thousands',{'':'None',auto:'Punctuation',space:'Space'},'');
  const headings=field(formatBox,'header','Include column headings','checkbox',true);
  const showUnits=field(formatBox,'showUnits','Append units to headings','checkbox',true);
  const parseNumbers=field(formatBox,'parseNumbers','Treat numeric text as numbers','checkbox',false);
  parseNumbers.title='Includes numeric cells from tables on screen. Leading zeros will be removed.';
  const meta=field(formatBox,'includeMeta','Embed source metadata','checkbox',!!runInfo);
  if(runInfo){
    meta.disabled=['stale','unavailable'].includes(runInfo.state)||!!runInfo.settings?.access;
    const info=el(pane,'p','Source metadata can include locations and orbit inputs. Delimited files with metadata start with one # line. Images use the revision in the filename.');
    button(info,'Save run JSON',()=>download(new Blob([JSON.stringify(metadata)],{type:'application/json'}),'run-'+runInfo.revision+'.json'));
  }
  const delimiters=group(layout,'File conventions');
  const grid=el(delimiters,'div','','se-grid');
  const delimiter=field(grid,'delimiter','Separator',{',':'Comma',';':'Semicolon','\t':'Tab','|':'Pipe'},',');
  const ending=field(grid,'lineEnding','Line endings',{crlf:'CRLF · Windows',lf:'LF · Unix'},'crlf');
  const guard=field(delimiters,'guard','Protect spreadsheet formula cells','checkbox',true);
  const bom=field(delimiters,'bom','Add UTF-8 byte order mark','checkbox',false);
  const bounds=group(layout,'Range, filter & order');
  const rowsGrid=el(bounds,'div','','se-grid se-trio');
  const limit=Math.max(1,data?.count??0),config={min:1,max:limit,step:1};
  const first=field(rowsGrid,'first','First row','number','',{...config,placeholder:'1'});
  const last=field(rowsGrid,'last','Last row','number','',{...config,placeholder:String(limit)});
  const stride=field(rowsGrid,'stride','Every Nth','number',1,{min:1,step:1});
  const filter=field(bounds,'field','Filter or sort by',Object.fromEntries(header.map((h,i)=>[i,h])),0);
  const choices=el(bounds,'div','','se-grid');
  const contains=field(choices,'contains','Contains','text','',{placeholder:'Any text'});
  const sort=field(choices,'sort','Order',{source:'Source order',asc:'Ascending',desc:'Descending'},'source');
  const low=field(choices,'low','Minimum','text','',{placeholder:'Value or ISO UTC'});
  const high=field(choices,'high','Maximum','text','',{placeholder:'Value or ISO UTC'});
  const complete=field(bounds,'complete','Exclude incomplete rows','checkbox',false);
  el(bounds,'p','Source rows start at 1. Bounds are inclusive and use source units. Sampling follows filtering and sorting.');
  const picture=el(pane,'div');
  const bg=field(picture,'background','Background',{dark:'Studio navy',transparent:'Transparent',white:'White'},'dark');
  const scale=field(picture,'scale','PNG size',{1:'Original size',2:'2× dimensions',3:'3× dimensions'},1);
  el(picture,'p','Captures the plot at the time you opened Export. Table filters apply only to data files.');
  const summary=el(right,'div','','se-summary');
  const view=el(right,'div','','se-preview');
  const detail=el(right,'p','','se-hint');
  const fields=el(right,'div','','se-columns');
  const tools=el(fields,'div','','se-tools');
  const heading=el(tools,'strong','Columns');
  const publish=data?.count&&publisher?.();
  if(publish){
    const original=()=>({data:qualityAt?{...data,qualityAt}:data,title,metadata,frames,units:header.map((h,i)=>{
      const s=sourceUnit(h,units?.[i]);
      return units?.[i]||(s.embedded?s.from:'');
    })});
    button(tools,'Publish column…',async()=>{
      try{await publish(original());dialog.close()}catch(e){note(e.message,true)}
    }).title='Reuse an original numeric column in Workbench before export formatting and filters';
    const design=button(tools,'Report Designer…',async()=>{
      const controller=new AbortController();
      const abort=()=>controller.abort();
      dialog.addEventListener('close',abort,{once:true});design.disabled=true;
      try{
        note('Preparing original rows…');
        await publish(original(),{signal:controller.signal,progress:p=>note('Preparing original rows · '+Math.floor(100*p)+'%')});
        dialog.close();
      }catch(e){if(!controller.signal.aborted)note(e.message,true)}
      finally{design.disabled=false;dialog.removeEventListener('close',abort)}
    });
    design.title='Freeze all original rows for comparison, graphing and analysis. Does not apply export filters.';
  }
  const search=el(tools,'input');
  search.type='search';search.placeholder='Find column';search.setAttribute('aria-label','Find column');
  button(tools,'All',()=>choose(true));
  button(tools,'None',()=>choose(false));
  el(fields,'p','Rename headings directly. Choose ƒ to adjust precision and supported units.','se-column-tip');
  const list=el(fields,'div','','se-list'),nav=el(fields,'div','','se-pages');
  const reset=button(foot,'Reset',()=>{
    preset.value='original';preset.onchange();saveBox.hidden=true;saveName.value='';
    pane.scrollTop=body.scrollTop=right.scrollTop=0;
  });
  reset.title='Restore export defaults';
  const copyButton=button(foot,'Copy',()=>run(true));copyButton.id='se-copy';
  const getButton=button(foot,'Download',()=>run(false),'primary');getButton.id='se-download';
  const isVisual=()=>fmt.value==='png'||fmt.value==='svg';
  const matched=()=>{const term=search.value.toLowerCase();return order.filter(i=>[header[i],labels[i]].some(v=>v.toLowerCase().includes(term)));};
  function choose(yes){
    for(const i of matched()){if(yes)selected.add(i);else selected.delete(i);}
    draw();refresh();
  }
  function expand(row,i){
    const spec=sourceUnit(header[i],units?.[i]);
    const item=perColumn[i]??{};
    const panel=el(row,'div','','se-column-settings');
    const notation=field(panel,'notation-'+i,'Numeric style',{'':'Default',fixed:'Fixed',scientific:'Scientific',exact:'Full precision'},item.notation||'');
    const digits=field(panel,'precision-'+i,'Decimal places','number',item.precision??'',{min:0,max:20,step:1,placeholder:'Use default'});
    let convert;
    if(spec.choices){
      const choices={'':'As supplied · '+spec.from};
      for(const unit of Object.keys(spec.choices))if(unit!==spec.from)choices[unit]=unit;
      convert=field(panel,'unit-'+i,'Output unit',choices,item.unit??'');
    }
    digits.disabled=notation.value==='exact';
    const enabled=()=>{
      const c={precision:digits.value,notation:notation.value,unit:convert?.value??''};
      if(c.precision||c.notation||c.unit)perColumn[i]=c;else delete perColumn[i];
      digits.disabled=notation.value==='exact';
      row.classList.toggle('se-configured',!!perColumn[i]);
      update();
    };
    const reset=button(panel,'Reset',()=>{
      delete perColumn[i];draw();refresh();
    });
    reset.setAttribute('aria-label','Reset '+header[i]+' formatting');
    panel.oninput=enabled;
  }
  function draw(){
    list.replaceChildren();nav.replaceChildren();
    const found=matched(),n=50;
    page=Math.max(0,Math.min(Math.ceil(found.length/n)-1,page));
    const begin=page*n,shown=found.slice(begin,begin+n);
    if(!found.length)el(list,'p','No matching columns.');
    if(found.length>n){
      button(nav,'Previous',()=>{page--;draw();list.scrollTop=0;}).disabled=!page;
      el(nav,'span',(begin+1)+'–'+(begin+shown.length)+' of '+countText(found.length));
      button(nav,'Next',()=>{page++;draw();list.scrollTop=0;}).disabled=begin+shown.length>=found.length;
    }
    for(const i of shown){
      const row=el(list,'div','','se-column');row.dataset.index=i;
      const select=el(row,'input');select.type='checkbox';select.name='column-'+i;select.checked=selected.has(i);
      select.setAttribute('aria-label','Include '+header[i]);
      const edit=el(row,'input');
      edit.name='heading-'+i;edit.value=labels[i];edit.title=header[i];edit.placeholder=header[i];
      edit.setAttribute('aria-label','Heading for '+header[i]);
      edit.disabled=!select.checked;
      select.onchange=()=>{if(select.checked)selected.add(i);else selected.delete(i);edit.disabled=!select.checked;refresh();};
      edit.oninput=()=>{labels[i]=edit.value;update();};
      row.classList.toggle('se-configured',!!perColumn[i]);
      const format=button(row,'ƒ',()=>{
        opened=opened===i?-1:i;draw();
        const current=list.querySelector('[data-index="'+i+'"]');
        current.querySelector('.se-config').focus({preventScroll:true});
        current.scrollIntoView({block:'nearest'});
      },'se-config');
      format.setAttribute('aria-label','Format '+header[i]);
      format.setAttribute('aria-expanded',String(i===opened));
      format.title='Format '+header[i]+' · precision and units';
      for(const d of [-1,1]){
        const index=order.indexOf(i),dest=index+d;
        const key=d<0?'up':'down';
        const move=button(row,d<0?'↑':'↓',()=>{
          [order[index],order[dest]]=[order[dest],order[index]];
          page=Math.floor(dest/n);draw();refresh();
          const box=list.querySelector('[data-index="'+i+'"]');
          box?.querySelector('button:not(:disabled)')?.focus();
        });
        move.setAttribute('aria-label','Move '+header[i]+' '+key);
        move.title='Move '+key;
        move.disabled=dest<0||dest>=order.length||!!search.value;
      }
      if(i===opened)expand(row,i);
    }
  }
  search.oninput=()=>{page=0;draw();};
  const styleFields=[fmt,precision,missingValue,time,stamp,decimal,grouping,headings,showUnits,delimiter,ending,guard,bom,bg,scale];
  const style=()=>Object.fromEntries(styleFields.map(n=>[n.name,n.type==='checkbox'?n.checked:n.value]));
  const original=style(),defaultEpoch=epoch.value;
  const presets=loadPresets();
  function populate(n=-1){
    setChoices(preset,{original:'Default settings'});
    for(const [i,p] of presets.entries())preset.add(new Option(p.name,i));
    preset.value=n<0?'original':String(n);remove.disabled=n<0;
  }
  function changePreset(save){
    try{
      const items=[...presets],label=saveName.value.trim();
      if(save){
        check(label,'Enter a preset name.');
        check(!items.some(p=>p.name===label),'Choose a different preset name.');
        if(!isVisual())plan();
        items.push({name:label,options:style(),header,units,order:[...order],selected:[...selected],labels:[...labels],
          parseNumbers:parseNumbers.checked,perColumn:structuredClone(perColumn)});
      }else items.splice(+preset.value,1);
      savePresets(items);presets.splice(0,presets.length,...items);
      populate(save?items.length-1:-1);
      saveName.value='';saveBox.hidden=true;note(save?'Preset saved in this browser.':'Preset deleted.');
    }catch(e){note(e.message,true);}
  }
  populate();
  preset.onchange=()=>{
    const item=presets[Number(preset.value)],settings=item?.options??original;
    for(const n of styleFields){
      const v=settings[n.name];
      if(n.type==='checkbox')n.checked=!!v;
      else if(n.type!=='select-one'||Array.from(n.options).some(o=>o.value===String(v)))n.value=v;
    }
    const same=item&&JSON.stringify(item.header)===JSON.stringify(header)&&JSON.stringify(item.units)===JSON.stringify(units)&&Array.isArray(item.order)&&
      item.order.length===header.length&&new Set(item.order).size===header.length&&item.order.every(i=>all[i]===i)&&
      Array.isArray(item.selected)&&Array.isArray(item.labels)&&item.labels.length===header.length&&item.labels.every(n=>typeof n==='string');
    order=same?[...item.order]:[...all];
    selected=new Set(same?item.selected:all);labels=same?[...item.labels]:[...header];
    perColumn=same?structuredClone(item.perColumn??{}):{};
    parseNumbers.checked=!!(same&&item.parseNumbers);
    remove.disabled=!item;page=0;opened=-1;search.value='';
    if(!item){
      for(const n of [first,last,low,high,contains])n.value='';
      sort.value='source';filter.value='0';stride.value=1;epoch.value=defaultEpoch;complete.checked=false;meta.checked=!!runInfo;
    }
    draw();refresh();
    if(item&&!same)note('Different source columns. Applied file formatting only.');
  };
  function tableSettings(){
    const {bg,scale,background,...formatOptions}=style();
    return {...formatOptions,title,perColumn,epoch:epoch.value,parseNumbers:parseNumbers.checked,
      includeMeta:meta.checked&&(!!runInfo||['json','html'].includes(fmt.value)),labels,columns:order.filter(i=>selected.has(i)),
      first:first.value,last:last.value,stride:stride.value,field:filter.value,contains:contains.value,sort:sort.value,
      low:low.value,high:high.value,complete:complete.checked};
  }
  function plan(){return exportPlan(data,{...tableSettings(),metadata,units})}
  const share=button(presetBar,'Save JSON',()=>{
    try{
      plan();
      download(new Blob([JSON.stringify(tableSettings(),null,2)],{type:'application/json'}),'table-preset.json');
      note('Saved column and formatting options for of_export. Review labels before sharing.');
    }catch(e){note(e.message,true)}
  });
  share.id='se-save-settings';
  share.title='Save the current table settings for a workflow or of_export script';
  function update(){clearTimeout(timer);timer=setTimeout(refresh,100);}
  let pending=false;
  function refresh(){
    clearTimeout(timer);
    if(pending)return;
    const mode=fmt.value,pic=isVisual(),json=mode==='json';
    layout.hidden=fields.hidden=pic;picture.hidden=!pic;share.hidden=pic;
    delimiters.hidden=!textTypes.includes(mode);
    delimiter.parentElement.hidden=mode!=='csv';
    scale.parentElement.hidden=mode!=='png';
    showUnits.parentElement.hidden=!(units?.some(v=>v)||Object.values(perColumn).some(v=>v.unit))||!headings.checked;
    stamp.parentElement.hidden=syntax.hidden=time.value!=='custom';
    epoch.parentElement.hidden=time.value!=='elapsed';
    regional.hidden=json;
    meta.parentElement.hidden=!metadata||pic||!(runInfo||json||mode==='html');
    headings.nextElementSibling.textContent=json?'Use column headings as JSON keys':'Include column headings';
    missingValue.placeholder=json?'null':'Blank';
    extension.textContent='.'+mode;
    heading.textContent='Columns · '+selected.size+' / '+header.length;
    getButton.disabled=copyButton.disabled=false;
    view.replaceChildren();note('Local export');
    summary.textContent='Preview';detail.textContent='';
    try{
      check(name.value.trim(),'Enter a filename.');
      if(pic){
        const zoom=mode==='png'?+scale.value:1;
        summary.textContent='Plot · '+(image.width*zoom)+' × '+(image.height*zoom)+' px';
        const paper=el(view,'div','','se-image');
        paper.style.backgroundColor=backgrounds[bg.value];
        if(image.svg)paper.append(image.visual.cloneNode(true));
        else paper.append(image.visual);
        detail.textContent=mode==='svg'?'SVG keeps paths and labels editable. Copy uses the SVG source.':'Image includes the displayed plot area.';
        return;
      }
      const p=plan();
      const nr=Math.min(p.count,7),nc=Math.min(p.labels.length,18);
      summary.textContent='Preview · '+countText(p.count)+' of '+countText(data.count)+(data.count===1?' row':' rows');
      const table=el(view,'table');
      if(headings.checked){
        const tr=el(el(table,'thead'),'tr');
        for(const label of p.labels.slice(0,nc))el(tr,'th',label);
      }
      const tbody=el(table,'tbody');
      for(let i=0;i<nr;i++){
        const tr=el(tbody,'tr');
        for(const cell of p.values(i,nc)){
          const str=asText(cell),td=el(tr,'td',str.slice(0,180));
          td.title=str.slice(0,1200);
        }
      }
      detail.textContent='Showing '+nr+(nr===1?' row':' rows')+' × '+nc+(nc===1?' column. ':' columns. ')+
        (json?(headings.checked?'JSON objects':'JSON arrays'):'Values before file quoting')+'.';
      if(!p.count)note(meta.checked?'No matching rows. The file will include the run metadata.':'No matching data rows.');
    }catch(e){
      note(e.message,true);getButton.disabled=copyButton.disabled=true;
    }
  }
  function changes(e){
    if([preset,saveName].includes(e.target))return;
    if(e.target.tagName==='SELECT'||e.target.type==='checkbox')refresh();else update();
  }
  pane.addEventListener('input',changes);
  draw();refresh();
  async function run(toClipboard){
    if(pending)return;
    clearTimeout(timer);
    pending=true;
    body.inert=true;
    reset.disabled=getButton.disabled=copyButton.disabled=true;
    const mode=fmt.value,file=safeName(name.value)+(runInfo&&(isVisual()||!meta.checked)?'-'+runInfo.state+'-'+runInfo.revision:'')+'.'+mode;
    try{
      check(name.value.trim(),'Enter a filename.');
      note('Preparing '+file+'…');
      const blob=isVisual()?await imageBlob(image,mode,backgrounds[bg.value],+scale.value):
        await dataBlob(plan(),()=>{check(dialog.open,'Export stopped.');});
      if(!dialog.open)return;
      if(toClipboard)await copy(blob,dialog);else download(blob,file);
      note((toClipboard?'Copied':'Download started')+' · '+countText(blob.size)+' bytes');
    }catch(e){note(e.message,true);}
    finally{
      pending=false;body.inert=false;
      reset.disabled=getButton.disabled=copyButton.disabled=false;
    }
  }
  return dialog;
}

