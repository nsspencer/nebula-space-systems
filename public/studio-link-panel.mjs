import {budgetWorker} from './compute-settings.mjs';
import {normalizeLink,radioFields,radioMenus} from './studio-link-budget.mjs';
import {mountEnvironment} from './rf-environment-editor.mjs';
import {mountElectronics} from './rf-electronics-editor.mjs';
import {linkedFields,selectedRefs,hardware} from './rf-equipment.mjs';
import {rfExport,rfFrame,propertyRows,radioSource,radioRun} from './rf-export.mjs';

const style=`
#sd-downlink{background:#0c1b2c;color:#e5eff8;font:12px/1.55 var(--mono);width:min(1010px,94vw);max-height:91dvh;padding:0;overflow:auto;border:1px solid #395367;border-radius:12px;color-scheme:dark}
#sd-downlink::backdrop{background:#010914c9}
#sd-downlink *{box-sizing:border-box;min-width:0}
#sd-downlink :is(h2,p){margin:0}
#sd-downlink h2{font:400 25px/1.3 var(--serif);color:#fff4e1}
#sd-downlink :is(header,footer){padding:12px 20px;display:flex;align-items:center;gap:12px;justify-content:space-between;background:#101f32;position:sticky;z-index:1}
#sd-downlink header{top:0;border-bottom:1px solid #abc6e02b}
#sd-downlink footer{bottom:0;border-top:1px solid #abc6e02b}
#sd-downlink main{display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:18px}
#sd-downlink :is(button,input,select,textarea){color:#e5eff8;border:1px solid #abc6e047;border-radius:5px;background:#061222;font:inherit;padding:7px;width:100%}
#sd-downlink [hidden]{display:none!important}
#sd-downlink :disabled{opacity:.5}
#sd-downlink button{width:auto;color:#7ddce7;cursor:pointer}
#sd-downlink button:hover{border-color:#7ddce7}
#sd-downlink footer button{color:#071425;background:#ffcf93;flex:none}
#sd-downlink :is(details,article){border:1px solid #abc6e02b;border-radius:7px;margin:8px 0;padding:10px}
#sd-downlink summary{color:#ffcf93;cursor:pointer}
#sd-downlink .numbers{display:grid;gap:8px;grid-template-columns:repeat(2,minmax(0,1fr));margin-top:8px}
#sd-downlink :is(p,label){display:block;font-size:11px;color:#b3c7d9;overflow-wrap:anywhere;margin:6px 0}
#sd-downlink output{color:#ffcf93}
#sd-downlink b{display:block;font-weight:500;color:#7ddce7;font-size:14px}
#sd-downlink .chart{display:block;height:64px;width:100%;border-bottom:1px solid #6b879e;margin:10px 0;cursor:crosshair}
#sd-downlink .flow{border-radius:6px;padding:10px;background:#071421}
#sd-downlink .stage{display:grid;grid-template-columns:1.15fr 1fr 108px;gap:6px;align-items:center;padding:3px 0;font-size:11px}
#sd-downlink .stage i{height:6px;border-radius:2px;background:linear-gradient(to right,var(--color) var(--fill),#66809835 var(--fill))}
#sd-downlink .stage span:last-child{text-align:right;color:var(--color)}
#sd-downlink .metric{padding-top:7px;border-top:1px solid #405363}
#sd-downlink .metric b{font-size:13px}
#sd-downlink .row-nav{display:flex;gap:10px;align-items:center;justify-content:space-between;margin:6px 0}
#sd-downlink .row-nav button{padding:3px 6px}
#sd-downlink .side{position:sticky;top:63px;align-self:start;max-height:calc(91dvh - 141px);overflow:auto;scrollbar-gutter:stable}
#sd-downlink .rows{max-height:360px;overflow:auto}
#sd-downlink .rows summary{color:#e1ecf8}
#sd-downlink .rows .off{color:#ffab79}
@media(max-width:820px){#sd-downlink main{grid-template-columns:1fr;padding:10px;gap:10px}#sd-downlink .side{position:static;max-height:none;overflow:visible}#sd-downlink .stage{grid-template-columns:1.15fr .6fr 78px;font-size:10px}}
`;
const fmt=x=>Number.isFinite(x)?x.toLocaleString('en-US',{maximumFractionDigits:3}):'—';
const iso=t=>new Date(t).toISOString();
const utc=s=>{
  if(!s.trim())return null;
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?Z?$/.test(s))throw Error('Use an ISO UTC date and time.');
  const t=Date.parse(s.endsWith('Z')?s:s+'Z');
  if(!Number.isFinite(t)||iso(t).slice(0,10)!==s.slice(0,10))throw Error('Check the UTC date and time.');
  return t;
};
function el(parent,tag,text,cls){
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  parent.append(n);return n;
}
function button(parent,title,fn){const n=el(parent,'button',title);n.type='button';n.onclick=fn;return n;}
function section(parent,title,open=false){
  const n=el(parent,'details');n.open=open;
  el(n,'summary',title);return n;
}
function parseRows(text,environment){
  return text.split(/\r?\n/).filter(s=>s.trim()).map(row=>
    row.split(',').map((s,i)=>environment&&!i?utc(s.trim()):s.trim()?Number(s):NaN));
}
function budgetChart(host,r,profile){
  host.replaceChildren();
  if(r.eirpDbw==null){el(host,'p','No state in this interval.');return;}
  const box=el(host,'div',null,'flow');
  el(box,'b',iso(r.time).slice(11,23)+' UTC · '+(r.reason??r.mode));
  el(box,'p',fmt(r.rangeKm)+' km · '+(r.clearanceKm!=null?fmt(r.clearanceKm)+' km limb clearance':fmt(r.elevation)+'° elevation')+
    ' · '+fmt(1000*r.delayS)+' ms');
  const stages=[
    ['Transmitter',r.txDbw],
    ['EIRP',r.eirpDbw],['At isotropic Rx',r.powerDbw-r.rxGainDbi],['Rx antenna',r.powerDbw],
    ['After filter',r.passbandDbw],['Thermal noise',r.noiseDbw,'#b1a5ff'],
    ['Interference',r.totalInterferenceDbw,'#ffad74'],['Output signal',r.outputDbw]
  ];
  const levels=stages.filter(([k,v])=>v!==null&&k!=='Interference').map(([,v])=>v);
  const start=Math.min(...levels)-12,scale=100/(Math.max(...levels)-start);
  for(const [key,n,c='#7ddce7'] of stages){
    const row=el(box,'div',null,'stage');
    row.style.setProperty('--color',c);
    row.style.setProperty('--fill',(n==null?0:Math.max(0,Math.min(100,(n-start)*scale)))+'%');
    el(row,'span',key);el(row,'i');el(row,'span',fmt(n)+' dBW');
  }
  el(box,'p','Bar scale starts at '+fmt(start)+' dBW. Interference below this level is clipped on the plot.');
  if(profile.transmitter==='amplifier')el(box,'p','Amplifier output backoff '+fmt(r.backoffDb)+' dB'+
    (r.backoffDb===0?' · Saturated output limit reached':''));
  const metrics=el(box,'div',null,'numbers');
  for(const [title,n,unit] of [
    ['Service margin',r.marginDb,'dB'],['C/(N+I)',r.sinrDb,'dB'],
    ['Effective sensitivity',r.sensitivityDbw,'dBW'],['Saturation headroom',r.overloadDb,'dB'],
    ['System temperature',r.noiseK,'K'],['Receive G/T',r.gainToTempDbK,'dB/K'],
    ['Doppler',r.dopplerHz,'Hz'],['Signal in band',100*r.overlap,'%']
  ]){
    const metric=el(metrics,'div',title,'metric');
    el(metric,'b',fmt(n)+' '+unit);
  }
}
function display(host,result,pick,p,manifest){
  host.replaceChildren();
  if(!result.access.length){el(host,'p','No geometric passes in this window.');return;}
  const {index,access,rows,volumeMB,usableS,passive,crosslink}=result;
  const list=el(el(host,'label','Geometric pass · UTC'),'select');
  list.id='link-pass';
  access.forEach((r,i)=>list.add(new Option(iso(r.start).slice(5,19).replace('T',' ')+(crosslink?' · '+fmt((r.end-r.start)/1000)+' s':' · peak '+fmt(r.peakElevation)+'°'),i)));
  list.value=index;list.onchange=()=>pick(+list.value);
  const duration=(access[index].end-access[index].start)/1000;
  const amount=result.grossMB>volumeMB+1e-10?fmt(volumeMB)+' MB delivered · '+fmt(result.grossMB)+' MB gross · ':fmt(volumeMB)+' MB · ';
  el(host,'b',(passive?'':amount)+fmt(usableS)+' of '+fmt(duration)+' s '+(passive?'above threshold':'usable')).id='link-volume';
  const chart=el(host,'canvas',null,'chart');
  chart.width=900;chart.height=130;
  chart.setAttribute('aria-label',passive?'Threshold pass and fail intervals':'Usable rate over this pass');
  const ctx=chart.getContext('2d');
  const peak=rows.reduce((v,r)=>Math.max(v,r.rateMbps),1e-9);
  const totals=new Map();
  const x=t=>chart.width*(t-access[index].start)/(1000*duration);
  const title=r=>iso(r.start).slice(11,23)+' · '+(r.reason??r.mode)+(passive?'':' · '+fmt(r.rateMbps)+' Mbit/s');
  for(const r of rows){
    const h=r.reason?12:passive?120:120*r.rateMbps/peak;
    ctx.fillStyle=r.reason?'#ffab79':'#5ecbdf';
    ctx.fillRect(x(r.start),chart.height-h,Math.max(1,x(r.end)-x(r.start)-1),h);
    if(r.reason)totals.set(r.reason,(totals.get(r.reason)??0)+(r.end-r.start)/1000);
  }
  el(host,'p',(passive?'Measurement windows. ':'Usable rate. ')+'Orange marks unavailable intervals. Select a segment for its midpoint budget.');
  for(const [reason,duration] of totals)el(host,'p',reason+' · '+fmt(duration)+' s');
  const flow=el(host,'div');
  const nav=el(host,'div',null,'row-nav');
  const prev=button(nav,'Previous',()=>show(current-1));
  const currentText=el(nav,'span'),next=button(nav,'Next',()=>show(current+1));
  const trace=el(host,'div',null,'rows');
  let current;
  function show(i){
    current=Math.max(0,Math.min(i,rows.length-1));
    prev.disabled=!current;next.disabled=current===rows.length-1;
    currentText.textContent='Segment '+(current+1)+' / '+rows.length;
    const r=rows[current];
    budgetChart(flow,r,p);trace.replaceChildren();
    const line=section(trace,title(r));
    if(r.reason)line.firstChild.className='off';
    el(line,'p',fmt((r.end-r.start)/1000)+' s · '+fmt(r.rangeKm)+' km');
    el(line,'p','Gain '+fmt(r.txGainDbi)+' / '+fmt(r.rxGainDbi)+' dBi · Free-space loss '+fmt(r.freeSpaceDb)+' dB');
    el(line,'p','Rain '+fmt(r.rainDb)+' dB · Clear sky '+fmt(r.clearDb)+' dB · Polarization '+fmt(r.polarizationDb)+' dB');
    el(line,'p','Receiver '+fmt(r.powerDbw)+' dBW · C/N₀ '+fmt(r.cn0)+' dB-Hz · C/(N₀+I₀) '+fmt(r.cin0)+' dB-Hz');
    if(p.electronics||r.carriers?.length){
      el(line,'p','Front end '+fmt(r.frontEndDbw)+' dBW · Filtered '+fmt(r.filteredDbw)+' dBW · Compression '+fmt(r.compressionDb)+' dB');
      el(line,'p','Noise bandwidth '+fmt(r.noiseBandwidthHz)+' Hz · Output '+fmt(r.outputDbw)+' dBW');
      if(Number.isFinite(r.packetErrorRate))el(line,'p','Packet error '+fmt(100*r.packetErrorRate)+'% · Goodput '+fmt(r.goodputMbps)+' Mbit/s');
      if(r.calibrationClamped)el(line,'p','Outside the calibrated range. Endpoint values applied.');
    }
    if(p.rfEnvironment){
      for(const [k,name] of Object.entries({gasDb:'Gas · dB',cloudDb:'Cloud · dB',scintillationDb:'Scintillation · dB',skyNoiseK:'Sky · K',groupDelayNs:'Group delay · ns',faradayDeg:'Faraday rotation · °',maskDeg:'Horizon · °'}))
        if(Number.isFinite(r[k]))el(line,'p',name+'   '+fmt(r[k]));
    }
    let shown=0;
    function more(){
      const end=Math.min(r.carriers.length,shown+50);
      for(;shown<end;shown++){
        const c=r.carriers[shown];el(line,'p',c.name+' · '+fmt(c.inputDbw)+' dBW before filter · '+fmt(c.filteredDbw)+' dBW in band');
      }
      if(shown<r.carriers.length){
        const extra=button(line,'More signals · '+(r.carriers.length-shown)+' remaining',()=>{extra.remove();more();});
      }
    }
    if(r.carriers?.length)more();
    el(line,'p',(passive?'':'Es/N₀ '+fmt(r.esNo)+' dB · ')+'Margin '+fmt(r.marginDb)+' dB · Doppler '+fmt(r.dopplerHz)+' Hz · Delay '+fmt(1000*r.delayS)+' ms');
  }
  const bar=e=>{
    const bounds=chart.getBoundingClientRect(),t=access[index].start+duration*1000*(e.clientX-bounds.left)/bounds.width;
    return rows.findIndex(r=>t>=r.start&&t<r.end);
  };
  chart.onpointermove=e=>{const i=bar(e);chart.title=i<0?'':title(rows[i]);};
  chart.onclick=e=>{const i=bar(e);if(i>=0)show(i);};
  show(rows.findIndex(r=>r.start<=access[index].start+duration*500&&r.end>access[index].start+duration*500));
  const cols=[...new Set(rows.flatMap(Object.keys))].filter(k=>rows.every(r=>r[k]==null||typeof r[k]!=='object'));
  const segments=items=>[['start_utc','end_utc','midpoint_utc','duration_s',...cols],...items.map(r=>[
    iso(r.start),iso(r.end),r.time==null?null:iso(r.time),(r.end-r.start)/1000,...cols.map(k=>r[k])
  ])];
  radioSource(host,manifest,null,()=>({segment:current,pass:index}));
  rfExport(host,'Pass budget',{
    segments:{label:'All segments · data and plot',source:()=>({rows:segments(rows),
      visual:rfFrame(chart,passive?'Reception · cyan qualified, orange unavailable':'Data rate · '+fmt(peak)+' Mbit/s peak, orange unavailable',
        iso(access[index].start)+' – '+iso(access[index].end))})},
    qualified:{label:'Qualified segments',source:()=>({rows:segments(rows.filter(r=>r.qualified))})},
    sources:{label:'Sources before and after filtering',source:()=>({rows:[
      ['start_utc','end_utc','signal','id','frequency_MHz','width_MHz','antenna_dBW','input_dBW','admitted_fraction','in_band_dBW','manual'],
      ...rows.flatMap(r=>(r.carriers??[]).map(s=>[iso(r.start),iso(r.end),s.name,s.id,s.frequencyMHz,s.widthMHz,s.powerDbw,s.inputDbw,s.overlap,s.filteredDbw,!!s.local]))
    ]})},
    midpoint:{label:'Selected segment · full budget',source:()=>({rows:propertyRows(rows[current])})},
    passes:{label:'All geometric passes',source:()=>({rows:[
      ['pass','start_utc','end_utc','duration_s','peak_elevation_deg'],...access.map((r,i)=>[i+1,iso(r.start),iso(r.end),(r.end-r.start)/1000,r.peakElevation])
    ]})}
  });
  button(host,'Save segments CSV',()=>{
    const keys=cols;
    const sources=new Map();
    for(const row of rows)for(const c of row.carriers??[])sources.set(c.id,c.name);
    const quote=s=>/[",\n\r]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
    const headers=[...keys,...[...sources].flatMap(([id,name])=>['inputDbw','filteredDbw'].map(k=>'Source '+name+' ['+id+'] '+k))];
    const text=[headers.map(quote).join(','),...rows.map(row=>{
      const values=keys.map(k=>row[k]??''),carriers=new Map((row.carriers??[]).map(c=>[c.id,c]));
      for(const id of sources.keys()){
        const c=carriers.get(id);values.push(c?.inputDbw??'',c?.filteredDbw??'');
      }
      return values.map(x=>quote(String(x))).join(',');
    })].join('\r\n');
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/csv'}));
    a.download='rf-pass-'+manifest.revision+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  });
}

export function editLink(profile,onSave,context={}){
  const {record,station,start,end,uplink=false,peer}=context;
  const p=normalizeLink(profile??{}),dialog=el(document.body,'dialog');
  dialog.id='sd-downlink';dialog.setAttribute('aria-labelledby','link-title');
  el(dialog,'style',style);
  const head=el(dialog,'header');
  el(head,'h2',(peer?'Crosslink':uplink?'Uplink':'Downlink')+' profile').id='link-title';
  button(head,'Cancel',()=>dialog.close());
  const main=el(dialog,'main'),form=el(main,'div'),inspect=el(main,'div'),footer=el(dialog,'footer'),status=el(footer,'output');
  inspect.className='side';
  status.setAttribute('aria-live','polite');
  const fields={},pickers={},loads={};
  const refs=selectedRefs(p),shared=linkedFields(refs);
  if(refs.rfSignal)shared.push('start','end','txPattern');
  if(refs.rfChannel)shared.push('rxPattern');
  if(refs.rfEnvironment)shared.push('environment','atmosphere');
  if(shared.length)el(form,'p','Linked equipment controls the disabled settings. Edit '+Object.keys(refs).map(k=>hardware[k].label).join(', ')+' in the object tree.');
  function group(label,keys,help,open=false){
    const box=section(form,label,open),grid=el(box,'div',null,'numbers');
    for(const k of keys.split(' ')){
      const menu=radioMenus[k],[title,unit]=menu??radioFields[k]??[k==='start'?'Available from':'Until','UTC'];
      const caption=el(grid,'label',title+(menu||!unit?'':' · '+unit));
      const n=fields[k]=el(caption,menu?'select':'input');n.name=k;
      if(menu)for(const [key,label] of Object.entries(menu[1])){
        const spacecraft=k==='txLaw'?!uplink:!!peer||uplink;
        n.add(new Option(label==='Local vertical'?spacecraft?'Nadir':'Zenith':label,key));
      }
      else if(radioFields[k]){n.type='number';n.step='any';n.min=radioFields[k][3];n.max=radioFields[k][4];}
      else {n.type='datetime-local';n.step='.001';}
      n.value=menu||radioFields[k]?p[k]:p[k]==null?'':iso(p[k]).slice(0,-1);
    }
    if(help)el(box,'p',help);
    return box;
  }
  const carrier=group('Carrier and data rate','service frequencyMHz rxMHz bandwidthMHz signalWidthMHz minSnrDb symbolsMbaud waveform rolloff txPowerW noiseK implementationDb lossesDb',
    null,true);
  const help=el(carrier,'p');
  if(!('uplink' in context||context.txAntennas||context.rxAntennas||peer)){
    fields.service.value='data';fields.service.parentElement.hidden=true;
  }
  group('Receiver and hardware','transmitter txLossDb txGainDb txSatDbw noiseModel noiseFigureDb feederK gainDb rxLossDb sensitivityDbw overloadDbw',
    'Use transmit power above as the amplifier drive when enabled. Receiver thresholds and saturation refer to the filtered input after the receive feeder. Receiver gain affects output power. Use the temperature above as total system noise or antenna temperature feeding the noise figure model.');
  group('Timing and visibility','clock dopplerModel minElevation stepSeconds start end',
    'One-way light-time rate accounts for motion of the transmitter during propagation. Simultaneous geometry always uses projected velocity. Leave dates blank for continuous availability. Short events may require a smaller sampling step.');
  const syncDoppler=()=>{fields.dopplerModel.disabled=fields.clock.value==='simultaneous';};
  fields.clock.addEventListener('change',syncDoppler);syncDoppler();
  if(peer)fields.minElevation.parentElement.hidden=true;
  const antennas=group('Antennas and polarization','txGainDbi rxGainDbi txLaw rxLaw txOffset rxOffset txRoll rxRoll txPol rxPol txTilt rxTilt xpdDb',
    'Linked antennas supply gain, pointing and polarization. Inline patterns use a common tilt basis. Use 300 dB for ideal isolation. Each azimuth cut must span 0° through 180° with the same off-axis angles. Blank means constant gain.');
  const mounts=document.createElement('div');mounts.className='numbers';antennas.children[1].before(mounts);
  const choices={};
  for(const k of ['tx','rx']){
    const key=k+'Antenna',id=p[key+'Id'];
    choices[k]=[...(context[key+'s']??[])];
    if(p[key]&&!id)choices[k].push({id:'*snapshot',name:'Embedded antenna',antenna:p[key]});
    if(!choices[k].length&&!id)continue;
    const n=pickers[k]=el(el(mounts,'label',k==='tx'?'Transmit antenna':'Receive antenna'),'select');
    n.name=key+'Id';
    n.disabled=!!context[k+'Mount'];
    n.add(new Option('Inline pattern',''));
    for(const {name,id} of choices[k])n.add(new Option(name,id));
    if(id&&!choices[k].some(x=>x.id===id))n.add(new Option('Missing antenna · reassign',id));
    n.value=id??(p[key]?'*snapshot':'');
  }
  const weather=group('Weather and interference','rainRate rainHeightKm zenithDb interferenceDbw',
    peer?'Atmosphere is excluded between spacecraft. Background interference is total in-band received power after the feeder.':
    'Uniform rain layer with ITU-R P.838-3 specific attenuation. Interference is total in-band received power after the feeder. Each UTC row replaces the values above until the next row.');
  if(peer)for(const key of ['rainRate','rainHeightKm','zenithDb'])fields[key].parentElement.hidden=!p.rainRate;
  for(const key of ['txPattern','rxPattern','environment','atmosphere']){
    const env=key==='environment',gas=key==='atmosphere',parent=env||gas?weather:antennas;
    if(gas&&!peer)el(parent,'p','Optional frequency response. Add zenith attenuation and extra antenna noise to the values above. Interpolation is linear with the nearest endpoint held beyond the table.');
    const title=env?'UTC, rain mm/h, clear sky dB, interference dBW':gas?'Frequency MHz, added zenith dB, added antenna K':(key==='txPattern'?'Transmit':'Receive')+' · azimuth °, off-axis °, relative gain dB';
    const n=fields[key]=el(el(parent,'label',title),'textarea');
    n.name=key;n.rows=3;
    n.placeholder=env?'2026-12-15T12:00:00Z, 20, 0.35, -150':gas?'2000,0.04,2\n8000,0.10,6':'0,0,0\n0,12,-3\n0,180,-45';
    n.value=p[key].map(row=>row.map((v,i)=>env&&!i?iso(v):v).join(',')).join('\n');
    const file=el(parent,'input');file.type='file';file.accept='.csv,.txt';file.hidden=true;
    file.onchange=async()=>{
      try{
        const f=file.files[0];if(!f)return;
        if(f.size>2e6)throw Error('Choose a CSV under 2 MB.');
        n.value=await f.text();n.dispatchEvent(new Event('input',{bubbles:true}));
      }catch(e){status.textContent=e.message;}
    };
    loads[key]=button(parent,'Load '+(env?'conditions':gas?'atmosphere':key==='txPattern'?'transmit pattern':'receive pattern')+' CSV',()=>file.click());
    if(gas&&peer)n.parentElement.hidden=loads[key].hidden=true;
  }
  const synthetic=section(form,'Additional signals');
  el(synthetic,'p','Model simultaneous rectangular spectra at the receive antenna. Only the fraction inside the receiver filter adds to interference. Leave UTC times blank to keep a signal on. All pages are evaluated together.');
  const signals=p.signals.map(s=>({...s})),size=12;
  let first=0;
  const summary=el(synthetic,'p'),nav=el(synthetic,'div',null,'row-nav');
  const prev=button(nav,'Previous signals',()=>showSignals(first-size));
  const jump=el(el(nav,'label','Signal '),'input');
  jump.name='signal-number';jump.type='number';jump.min=1;jump.step=1;
  jump.onchange=()=>showSignals(jump.valueAsNumber-1);
  jump.oninput=e=>e.stopPropagation();
  const next=button(nav,'Next signals',()=>showSignals(first+size));
  const signalList=el(synthetic,'div');
  function showSignals(index){
    const n=signals.length;
    first=Math.max(0,Math.floor(Math.min(index||0,n-1)/size)*size);
    nav.hidden=n<=size;prev.disabled=!first;next.disabled=first+size>=n;
    jump.max=n;jump.value=first+1;
    summary.textContent=n?'Signals '+(first+1)+'–'+Math.min(first+size,n)+' of '+fmt(n)+' · '+fmt(n)+' checks per budget sample.':'No manual signals.';
    signalList.replaceChildren();
    for(let i=first;i<Math.min(n,first+size);i++)addSignal(signals[i],i);
  }
  function addSignal(data,index){
    const panel=el(signalList,'article');
    el(panel,'b','Signal '+(index+1));
    const row=el(panel,'div',null,'numbers');
    for(const [key,title] of [['name','Name'],['frequencyMHz','Center · MHz'],['widthMHz','Width · MHz'],['powerDbw','Power · dBW'],['start','Start · UTC'],['end','End · UTC']]){
      const n=el(el(row,'label',title),'input');
      n.name='signal-'+key;
      const isTime=key==='start'||key==='end';
      n.type=isTime?'datetime-local':key==='name'?'text':'number';
      if(key==='name')n.maxLength=80;
      else n.step=isTime?'.001':'any';
      if(data[key]!=null)n.value=isTime&&typeof data[key]==='number'?iso(data[key]).slice(0,-1):data[key];
      n.oninput=n.onchange=()=>{data[key]=isTime||key==='name'?n.value:n.valueAsNumber;};
    }
    button(panel,'Remove signal',()=>{signals.splice(index,1);showSignals(first);form.dispatchEvent(new Event('input'));});
  }
  showSignals(0);
  button(synthetic,'Add signal',()=>{
    signals.push({name:'Signal '+(signals.length+1),frequencyMHz:fields.rxMHz.valueAsNumber,widthMHz:1,powerDbw:-135});
    showSignals(signals.length-1);
    form.dispatchEvent(new Event('input'));
  }).id='link-add-signal';
  const readElectronics=mountElectronics(form,p,[
    ...(!refs.rfSignal?['source']:[]),...(!refs.rfChannel?['filter','receiver','quality']:[]),'relay'
  ]);
  const readEnvironment=refs.rfEnvironment?()=>p.rfEnvironment:mountEnvironment(form,p);
  function refresh(){
    const passive=fields.service.value==='passive';
    const fixed=p.emissionMode?p.emissionMode==='passive':passive;
    fields.signalWidthMHz.parentElement.hidden=!fixed;
    fields.minSnrDb.parentElement.hidden=!passive;
    fields.rolloff.parentElement.hidden=fixed;
    fields.symbolsMbaud.parentElement.hidden=passive&&fixed;
    for(const k of ['waveform','implementationDb'])fields[k].parentElement.hidden=passive;
    for(const k of ['noiseFigureDb','feederK'])fields[k].parentElement.hidden=fields.noiseModel.value==='system';
    for(const k of ['txGainDb','txSatDbw'])fields[k].parentElement.hidden=fields.transmitter.value==='output';
    for(const k of ['tx','rx']){
      const linked=!!pickers[k]?.value;
      for(const stem of ['GainDbi','Law','Offset','Roll','Pol','Tilt','Pattern'])fields[k+stem].disabled=linked;
      loads[k+'Pattern'].disabled=linked;
    }
    for(const key of shared){
      if(fields[key])fields[key].disabled=true;
      if(loads[key])loads[key].disabled=true;
    }
    help.textContent=passive?'Measure filtered power and C/(N+I) over the receiver band. This mode counts qualifying time without decoding or generating data.':
      'The Doppler-shifted waveform must fit inside the receiver band. Adaptive operation selects the fastest supported DVB-S2 mode with margin.';
  }
  refresh();form.addEventListener('input',refresh);
  function read(){
    const raw={electronics:readElectronics(),rfEnvironment:readEnvironment(),emissionMode:p.emissionMode};
    for(const [key,id] of Object.entries(refs))raw[key+'Id']=id;
    for(const [key,n] of Object.entries(fields)){
      raw[key]=n.disabled||n.parentElement.hidden?p[key]:radioMenus[key]?n.value:radioFields[key]?n.valueAsNumber:
        n.type==='datetime-local'?utc(n.value):parseRows(n.value,key==='environment');
    }
    for(const k of ['tx','rx']){
      const id=pickers[k]?.value,key=k+'Antenna';
      if(!id)continue;
      const choice=choices[k].find(x=>x.id===id);
      if(!choice)throw Error('Select an available antenna on the '+(k==='tx'?'transmitter.':'receiver.'));
      raw[key]=choice.antenna;
      if(id!=='*snapshot')raw[key+'Id']=id;
    }
    const instant=t=>typeof t==='string'?utc(t):t;
    raw.signals=signals.map(r=>({...r,start:instant(r.start),end:instant(r.end)}));
    return normalizeLink(raw);
  }
  let worker,abort;
  const stop=()=>{worker?.terminate();worker=null;if(abort)abort.hidden=true;};
  dialog.onclose=()=>{stop();dialog.remove();};
  button(footer,'Apply profile',()=>{
    try{onSave(read());dialog.close();}catch(e){status.textContent=e.message;}
  }).id='link-apply';
  el(inspect,'b','Pass budget');
  el(inspect,'p','Inspect one link before applying route constraints, scheduling, storage or energy limits.');
  if(context.routeLimits)el(inspect,'p','Ignored by this profile preview · '+context.routeLimits+
    '. Run the chain for service including the route, endpoint limits and additional gates.');
  const span={name:'Link preview',start:start??null,end:end??null,epoch:start??null};
  const endpoints=[record&&'sat:'+record[0],peer&&'sat:'+peer[0],station?.id&&'point:'+station.id];
  radioSource(inspect,()=>radioRun(span,'link-profile',{profile:read()},[],endpoints));
  rfExport(inspect,'Link properties',{
    profile:{label:'Current profile',source:()=>({rows:propertyRows(read())})},
    blockers:{label:'Manual signals',source:()=>({rows:[
      ['name','frequency_MHz','width_MHz','power_dBW','start_utc','end_utc'],
      ...read().signals.map(s=>[s.name,s.frequencyMHz,s.widthMHz,s.powerDbw,s.start==null?null:iso(s.start),s.end==null?null:iso(s.end)])
    ]})}
  });
  if(record&&(station||peer)&&Number.isFinite(start)&&Number.isFinite(end)){
    el(inspect,'p',uplink?station.label+' → '+record[1]:record[1]+' → '+(peer?peer[1]:station.label));
    const preview=button(inspect,'Analyze passes',()=>run(0));
    preview.id='link-analyze';
    abort=button(inspect,'Stop',()=>{stop();status.textContent='Pass analysis stopped.';});
    abort.hidden=true;
    const result=el(inspect,'article');result.hidden=true;
    function run(index){
      stop();
      try{
        const profile=read();
        const checks=Math.ceil(2*(end-start)/(1000*profile.stepSeconds))*profile.signals.length;
        if(checks>=1e8&&!confirm('Continuous visibility for this window would require about '+fmt(checks)+
          ' manual signal checks before event refinement. Only the selected pass is inspected. You can stop the worker while it runs. Continue?'))return;
        const request={profile,context:{record,station,start,end,uplink,peer,
          interferers:context.interferers,upstream:context.upstream},index};
        const manifest=radioRun(span,'pass-budget',request,[],endpoints);
        status.textContent='Computing on this device…';
        const active=worker=budgetWorker(new URL('./studio-link-pass.mjs?inspect',import.meta.url),'Pass detail',{interactive:true});
        abort.hidden=false;
        worker.onmessage=({data})=>{
          if(active!==worker)return;
          stop();status.textContent=data.error??'';
          if(data.error)result.hidden=true;
          if(data.result){result.hidden=false;display(result,data.result,run,profile,manifest);}
        };
        worker.onerror=()=>{if(active!==worker)return;stop();result.hidden=true;status.textContent='Could not load the pass worker.';};
        worker.postMessage(request);
      }catch(e){stop();result.hidden=true;status.textContent=e.message;}
    }
    form.oninput=()=>{stop();result.hidden=true;status.textContent='Analyze passes to refresh the results.';};
  }else el(inspect,'p','Choose two endpoints and a scenario window for pass analysis.');
  dialog.showModal();
  return dialog;
}
