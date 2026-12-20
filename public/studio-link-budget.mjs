// One RF model for routed service, standalone RF measurements, spectrum,
// map cells, pass inspection and store-and-forward.
import {mountSignals,obstructions,rayMargin} from './gimbal.mjs';
import {normalizeAntenna,mountedReader,polarizationReader} from './rf-antenna.mjs';
import {installedTiming} from './rf-installation.mjs';
import {normalizeElectronics,shapeFor,transmittedFraction,receiverModel} from './rf-electronics.mjs';
import {normalizeEnvironment,environmentReader} from './rf-environment.mjs';
// Nominal spectral efficiencies (payload bits/symbol) and Es/N0 thresholds
// for DVB-S2 normal frames in AWGN, ETSI EN 302 307-1 V1.4.1, Table 13.
export const waveforms=[
  ['QPSK 1/4',.490243,-2.35],['QPSK 1/2',.988858,1],['QPSK 3/4',1.487473,4.03],
  ['8PSK 3/5',1.779991,5.50],['8PSK 3/4',2.228124,7.91],['8PSK 5/6',2.478562,9.35]
];
export const radioFields={
  frequencyMHz:['Carrier','MHz',8200,.001,1000000],
  rxMHz:['Receiver center','MHz',8200,.001,1000000],
  bandwidthMHz:['Receiver bandwidth','MHz',15,.000001,10000],
  symbolsMbaud:['Symbol rate','Mbaud',10,.000001,10000],
  rolloff:['Filter roll-off','',.25,0,1],
  txPowerW:['Transmit power or drive','W',5,1e-9,1e8],
  txGainDb:['Power amplifier gain','dB',20,0,120],
  txSatDbw:['Saturated output','dBW',10,-90,100],
  noiseK:['System or antenna temperature','K',290,.01,1e8],
  txLossDb:['Transmit feeder loss','dB',0,0,200],
  rxLossDb:['Receive feeder loss','dB',0,0,200],
  gainDb:['Receiver gain','dB',0,-120,200],
  noiseFigureDb:['Receiver noise figure','dB',2,0,80],
  feederK:['Receive feeder temperature','K',290,.01,1e5],
  sensitivityDbw:['Minimum input signal','dBW',-300,-500,100],
  overloadDbw:['Total input saturation','dBW',100,-500,150],
  minSnrDb:['Minimum C/(N+I)','dB',6,-100,100],
  signalWidthMHz:['Signal bandwidth','MHz',1,.000001,10000],
  xpdDb:['Cross-polar discrimination','dB',300,0,300],
  txGainDbi:['Transmit peak gain','dBi',12,-120,120],
  rxGainDbi:['Receive peak gain','dBi',35,-120,120],
  txTilt:['Transmit polarization tilt','°',0,-360,360],
  rxTilt:['Receive polarization tilt','°',0,-360,360],
  txOffset:['Transmitter pointing error','°',0,0,180],
  rxOffset:['Receiver pointing error','°',0,0,180],
  txRoll:['Transmitter pattern rotation','°',0,-360,360],
  rxRoll:['Receiver pattern rotation','°',0,-360,360],
  rainRate:['Rain rate','mm/h',0,0,1000],
  rainHeightKm:['Rain top above sea level','km',4.5,0,30],
  zenithDb:['Clear sky zenith loss','dB',.3,0,100],
  lossesDb:['Additional path loss','dB',1,0,200],
  implementationDb:['Implementation margin','dB',1,0,100],
  interferenceDbw:['In-band interference','dBW',-300,-300,100],
  minElevation:['Elevation mask','°',5,0,90],
  stepSeconds:['Mode sampling','s',2,.1,60]
};
export const polarization={linear:'Linear',rhcp:'Right circular',lhcp:'Left circular'};
// Numeric inputs for parameter studies and linked Workbench calculations.
export const radioAxes=['txPowerW','noiseK','txGainDbi','rxGainDbi','rainRate','zenithDb','lossesDb','implementationDb','interferenceDbw','symbolsMbaud','bandwidthMHz',
  'txLossDb','rxLossDb','gainDb','noiseFigureDb','feederK','sensitivityDbw','overloadDbw','minSnrDb','signalWidthMHz','xpdDb',
  'txGainDb','txSatDbw','frequencyMHz','rxMHz','minElevation','rolloff','rainHeightKm',
  'txTilt','rxTilt','txOffset','rxOffset','txRoll','rxRoll'];
export const radioObservables={
  marginDb:['Service margin','dB'],delayMs:['Applied light time','ms'],powerDbw:['Receive antenna power','dBW'],
  eirpDbw:['Directional EIRP','dBW'],passbandDbw:['In-band input signal','dBW'],noiseDbw:['Thermal noise','dBW'],
  txDbw:['Transmitter output','dBW'],backoffDb:['Output backoff','dB'],
  noiseK:['Effective system temperature','K'],gainToTempDbK:['Receive G/T','dB/K'],
  snrDb:['In-band C/N','dB'],sinrDb:['In-band C/(N+I)','dB'],totalInterferenceDbw:['In-band interference','dBW'],
  sensitivityDbw:['Effective sensitivity','dBW'],overloadDb:['Saturation headroom','dB'],outputDbw:['Output signal','dBW'],
  qualified:['Meets receiver requirements','1'],overlap:['Signal fraction in band','1'],
  cn0:['Carrier to noise density','dB-Hz'],cin0:['Carrier to noise plus interference density','dB-Hz'],
  esNo:['Symbol energy ratio','dB'],dopplerHz:['Doppler shift','Hz'],tuneMHz:['Tuning headroom','MHz'],
  txGainDbi:['Directional transmit gain','dBi'],rxGainDbi:['Directional receive gain','dBi'],
  freeSpaceDb:['Free-space loss','dB'],rainDb:['Rain attenuation','dB'],clearDb:['Clear sky loss','dB'],polarizationDb:['Polarization mismatch','dB'],
  frontEndDbw:['Front-end aggregate input','dBW'],filteredDbw:['Filtered aggregate power','dBW'],
  noiseBandwidthHz:['Equivalent noise bandwidth','Hz'],compressionDb:['Gain compression','dB'],
  effectiveGainDb:['Applied receiver gain','dB'],adcNoiseDbw:['Input-referred ADC noise','dBW'],
  bitErrorRate:['Bit error probability','1'],packetErrorRate:['Packet error probability','1'],
  goodputMbps:['Delivered rate','Mbit/s'],frequencyErrorHz:['Transmitter clock offset','Hz'],
  receiverClockHz:['Installed receiver offset','Hz'],installedDelayNs:['Uncorrected instrument delay','ns'],
  delayResidualNs:['Residual instrument delay','ns'],clockDifferenceNs:['Receiver minus transmitter clock','ns'],
  timeTagBiasNs:['One-way time tag bias','ns'],timingCalibrated:['Within calibration','1'],
  gasDb:['Atmospheric gas','dB'],cloudDb:['Cloud absorption','dB'],scintillationDb:['Scintillation loss','dB'],
  skyNoiseK:['Environmental noise','K'],groupDelayNs:['Ionospheric group delay','ns'],faradayDeg:['Faraday rotation','°'],
  maskDeg:['Local horizon','°']
};
// Additional Workbench selectors read the same instantaneous budget. Keep the
// generated chain layout unchanged for projects authored by earlier versions.
const driveQuantities=Object.fromEntries(['tx','rx'].flatMap(side=>Object.entries({
  mountRate:['Mount angular speed','°/s'],mountError:['Mount error','°'],mountClearance:['Body clearance','°'],...mountSignals
}).map(([key,[name,unit]])=>[side+'M'+key.slice(1),[(side==='tx'?'Transmit':'Receive')+' · '+name,unit]])));
export const pathQuantities={
  ...driveQuantities,
  ...radioObservables,
  rangeKm:['Signal path length','km'],radialKmS:['Range rate','km/s'],sourceProjectionKmS:['Source line-of-sight velocity','km/s'],
  elevation:['Station elevation','°'],groundAz:['Ground azimuth','°'],latitudeDeg:['Station latitude','°'],
  longitudeDeg:['Station longitude','°'],heightKm:['Station height','km'],clearanceKm:['Crosslink limb clearance','km'],
  txAz:['Transmit ray azimuth','°'],txOff:['Transmit off-axis angle','°'],rxAz:['Receive ray azimuth','°'],rxOff:['Receive off-axis angle','°'],
  backgroundDbw:['Background interference','dBW'],totalInputDbw:['Total input power','dBW'],relayedNoiseDbw:['Relayed noise','dBW'],
  rateMbps:['Gross data rate','Mbit/s'],visible:['Geometric visibility','1'],active:['Active signal','1'],
  blocked:['Local obstruction','1'],limited:['Outside atmosphere model range','1'],calibrationClamped:['Calibration limit applied','1'],
  signalCount:['Contributing signals','1'],upstreamQualified:['Upstream qualification','1'],
  upstreamSinrDb:['Upstream C/(N+I)','dB'],upstreamRateMbps:['Upstream gross rate','Mbit/s'],
  upstreamGoodputMbps:['Upstream delivered rate','Mbit/s'],upstreamPacketErrorRate:['Upstream packet error probability','1']
};
export const carrierQuantities={
  present:['Present at receiver input','1'],frequencyMHz:['Frequency at receiver','MHz'],widthMHz:['Signal bandwidth','MHz'],
  powerDbw:['Antenna input power','dBW'],inputDbw:['Receiver input power','dBW'],
  overlap:['Power fraction admitted','1'],filteredDbw:['Power in passband','dBW']
};
export function carrierKey(row){return row.local?'manual:'+row.name:'signal:'+row.signalId;}
export function carrierOptions(rate,objects){
  if(rate?.op!=='downlinkRate')return {};
  const choices={},names=new Set();
  // local:0 on a pass is only a row number. Never silently retarget a live
  // channel if a signal is inserted ahead of it, removed or reordered.
  for(const signal of rate.downlink?.signals??[]){
    const key='manual:'+signal.name.trim();
    if(names.has(key))delete choices[key];
    else choices[key]='Manual · '+signal.name;
    names.add(key);
  }
  const {rfEnvironment,rfSignal,station}=rate.refs;
  const receiver=objects.get(station);
  for(const id of Object.values(objects.get(rfEnvironment)?.refs??{})){
    const s=objects.get(id);
    if(s?.op!=='rfSignal'||id===rfSignal||s.refs.parent===station)continue;
    if(objects.get(s.refs.parent)?.record||receiver?.record)choices['signal:'+id]=s.name+' · '+id;
  }
  return choices;
}
export function liveRadioValue(row,{quantity,carrier}){
  if(!row)return null;
  if(carrier){
    const s=row.carriers?.find(c=>carrierKey(c)===carrier);
    return quantity==='present'?Number(!!s):s?.[quantity]??null;
  }
  if(quantity==='delayMs')return row.delayS*1000;
  if(quantity==='signalCount')return row.carriers?.length??0;
  if(quantity==='groundAz'&&row.elevation==null)return null;
  const value=quantity.startsWith('upstream')?row.upstream?.[quantity[8].toLowerCase()+quantity.slice(9)]:row[quantity];
  return typeof value==='boolean'?Number(value):value??null;
}
export const radioMenus={
  service:['Service criterion',{data:'Decode communications',passive:'Passive RF measurement'}],
  transmitter:['Transmitter model',{output:'Specified output',amplifier:'Drive + power amplifier'}],
  noiseModel:['Temperature model',{system:'System at receiver input',figure:'Antenna + feeder + noise figure'}],
  clock:['Event time',{transmit:'At transmission',receive:'At reception',simultaneous:'Simultaneous geometry'}],
  dopplerModel:['Doppler model',{projected:'Projected velocity · first order',lightTime:'One-way light-time rate'}],
  waveform:['Modulation and coding',{adaptive:'Adaptive DVB-S2',...Object.fromEntries(waveforms.map(([key])=>[key,key]))}],
  txLaw:['Transmit pattern axis',{track:'Tracking',nadir:'Local vertical'}],
  rxLaw:['Receive pattern axis',{track:'Tracking',zenith:'Local vertical'}],
  txPol:['Transmit polarization',polarization],rxPol:['Receive polarization',polarization]
};
const check=(ok,message)=>{if(!ok)throw Error(message);};
const rad=Math.PI/180,db=x=>10*Math.log10(x);
const value=(v,lo,hi)=>Number.isFinite(v)&&v>=lo&&v<=hi;
function normalizePattern(pattern){
  if(pattern==null)return [];
  check(Array.isArray(pattern)&&pattern.length<=16384,'Use at most 16,384 antenna samples.');
  if(!pattern.length)return [];
  const rows=pattern.map(r=>{
    check(Array.isArray(r)&&r.length===3&&value(r[0],0,360)&&r[0]<360&&value(r[1],0,180)&&value(r[2],-300,0),
      'Each antenna row needs azimuth [0,360), off-axis angle [0,180] and a relative gain from −300 to 0 dB.');
    return [...r];
  }).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const width=rows.findIndex(r=>r[0]!==rows[0][0]);
  const n=width===-1?rows.length:width;
  check(n>=2&&rows[0][1]===0&&rows[n-1][1]===180&&rows.length%n===0&&rows.every(([az,angle],i)=>
    angle===rows[i%n][1]&&(i%n?az===rows[i-1][0]&&angle>rows[i-1][1]:!i||az>rows[i-1][0])),
    'Give each azimuth the same distinct off-axis samples including 0° and 180°.');
  return rows;
}
export function normalizeLink(raw={}){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw),'Choose a radio profile.');
  const out={};
  for(const [key,[label,unit,defaultValue,min,max]] of Object.entries(radioFields)){
    const n=raw[key]??(key==='rxMHz'?out.frequencyMHz:defaultValue);
    check(value(n,min,max),label+' must be between '+min+' and '+max+' '+unit+'.');
    out[key]=n;
  }
  for(const [key,[label,choices]] of Object.entries(radioMenus)){
    const selected=raw[key]??Object.keys(choices)[0];
    check(typeof selected==='string'&&Object.hasOwn(choices,selected),'Check '+label+'.');
    out[key]=selected;
  }
  if(raw.emissionMode!=null){
    check(typeof raw.emissionMode==='string'&&Object.hasOwn(radioMenus.service[1],raw.emissionMode),'Check the signal emission mode.');
    out.emissionMode=raw.emissionMode;
  }
  for(const k of ['start','end']){
    out[k]=raw[k]??null;
    check(out[k]===null||Number.isSafeInteger(out[k])&&Math.abs(out[k])<=8640000000000000,'Choose a valid UTC availability time.');
  }
  check(out.start==null||out.end==null||out.end>out.start,'End the profile after its start.');
  check(out.overloadDbw>out.sensitivityDbw,'Total input saturation must exceed minimum input signal.');
  for(const key of ['rfSignalId','rfChannelId','rfEnvironmentId'])if(raw[key]!=null){
    check(typeof raw[key]==='string'&&raw[key].length>0&&raw[key].length<=256,'Choose a valid shared RF reference.');
    out[key]=raw[key];
  }
  if(raw.electronics!=null)out.electronics=normalizeElectronics(raw.electronics);
  if(raw.rfEnvironment!=null)out.rfEnvironment=normalizeEnvironment(raw.rfEnvironment);
  for(const key of ['txAntenna','rxAntenna']){
    const id=raw[key+'Id'];
    if(id!=null){
      check(typeof id==='string'&&id.length>0&&id.length<=256,'Choose an available linked antenna.');
      out[key+'Id']=id;
    }
    if(raw[key]!=null)out[key]=normalizeAntenna(raw[key]);
  }
  for(const key of ['txPattern','rxPattern'])out[key]=normalizePattern(raw[key]);
  const signals=raw.signals??[];
  check(Array.isArray(signals),'Provide the additional signals as a list.');
  out.signals=signals.map((r,i)=>{
    const {name,frequencyMHz,widthMHz,powerDbw,start=null,end=null}=r??{};
    check(typeof name==='string'&&name.trim()&&name.length<=80&&!/[,\n\r\x00]/.test(name)&&
      value(frequencyMHz,.001,1e6)&&value(widthMHz,.000001,10000)&&value(powerDbw,-300,100)&&
      [start,end].every(t=>t===null||Number.isSafeInteger(t)&&Math.abs(t)<=8640000000000000)&&
      (start==null||end==null||start<end),'Check synthetic signal '+(i+1)+' for name, frequency, width, power and valid UTC start/end.');
    return {name:name.trim(),frequencyMHz,widthMHz,powerDbw,start,end};
  });
  const spectrum=raw.atmosphere??[];
  check(Array.isArray(spectrum)&&spectrum.length<=8192,'Use up to 8,192 atmospheric frequency samples.');
  out.atmosphere=spectrum.map((r,i)=>{
    check(Array.isArray(r)&&r.length===3&&value(r[0],.001,1e6)&&value(r[1],0,100)&&value(r[2],0,1e8)&&
      (!i||r[0]>spectrum[i-1][0]),'Supply increasing frequency, added zenith loss and extra antenna temperature at row '+(i+1)+'.');
    return [...r];
  });
  const weather=raw.environment??[];
  check(Array.isArray(weather)&&weather.length<=20000,'Use up to 20,000 weather samples.');
  out.environment=weather.map((r,i)=>{
    check(Array.isArray(r)&&r.length===4&&Number.isSafeInteger(r[0])&&Math.abs(r[0])<=8640000000000000&&
      (!i||r[0]>weather[i-1][0])&&value(r[1],0,1000)&&value(r[2],0,100)&&value(r[3],-300,100),
      'Use increasing UTC times with rain rate, zenith loss and in-band interference. Check row '+(i+1)+'.');
    return [...r];
  });
  check(out.frequencyMHz>=1000||out.rainRate===0&&out.environment.every(r=>r[1]===0),
    'The P.838-3 model starts at 1 GHz. Set rain to zero or choose a supported carrier.');
  return out;
}

// ITU-R P.838-3 equations 1–5. Inputs are GHz, degrees and millimeters/hour.
const fit=(f,m,b,...terms)=>terms.reduce((s,[a,x,w])=>s+a*Math.exp(-(((f-x)/w)**2)),m*f+b);
export function rainCoefficients(ghz){
  const f=Math.log10(ghz);
  return [
    10**fit(f,-.18961,.71147,[-5.3398,-.10008,1.13098],[-.35351,1.2697,.454],[-.23789,.86036,.15354],[-.94158,.64552,.16817]),
    10**fit(f,-.16398,.63297,[-3.80595,.56934,.81061],[-3.44965,-.22911,.51059],[-.39902,.73042,.11899],[.50167,1.07319,.27195]),
    fit(f,.67849,-1.95537,[-.14318,1.82442,-.55187],[.29591,.77564,.19822],[.32177,.63773,.13164],[-5.37610,-.96230,1.47828],[16.1721,-3.2998,3.4399]),
    fit(f,-.053739,.83433,[-.07771,2.3384,-.76284],[.56727,.95545,.54039],[-.20238,1.1452,.26809],[-48.2991,.791669,.116226],[48.5833,.791459,.116479])
  ];
}
export function rainSpecific([kh,kv,ah,av],rate,elevation,tilt,rainProjection){
  const p=Math.cos(elevation*rad)**2*(rainProjection??Math.cos(2*tilt*rad));
  const k=(kh+kv+(kh-kv)*p)/2;
  return k*rate**((kh*ah+kv*av+(kh*ah-kv*av)*p)/(2*k));
}
function lower(rows,n,offset,stride,count,x){
  let a=0,b=count;
  while(a<b){
    const mid=(a+b)>>1;
    if(rows[offset+mid*stride][n]<=x)a=mid+1;else b=mid;
  }
  return a-1;
}
export function patternReader(rows){
  if(!rows.length)return ()=>0;
  const change=rows.findIndex(r=>r[0]!==rows[0][0]),width=change<0?rows.length:change,columns=rows.length/width;
  const lerp=(a,b,f)=>a+(b-a)*f;
  return (az,off)=>{
    az=((az%360)+360)%360;off=Math.min(180,Math.max(0,off));
    const j=Math.min(width-2,lower(rows,1,0,1,width,off)),f=(off-rows[j][1])/(rows[j+1][1]-rows[j][1]);
    const at=i=>lerp(rows[width*i+j][2],rows[width*i+j+1][2],f);
    if(columns===1)return at(0);
    const left=(lower(rows,0,0,width,columns,az)+columns)%columns,right=(left+1)%columns;
    return lerp(at(left),at(right),((az-rows[left*width][0]+360)%360)/((rows[right*width][0]-rows[left*width][0]+360)%360));
  };
}

const linear=db=>10**(db/10);
export function signalWidth(p){
  // A shared transmitter's occupied width stays fixed when a receiver switches
  // between a power measurement and a decoding criterion.
  return (p.emissionMode??p.service)==='passive'?p.signalWidthMHz:p.symbolsMbaud*(1+p.rolloff);
}
// Rectangular signal and passband. Distances from center avoid subtracting
// two carrier-sized numbers when the signal is narrower than a frequency bin.
export function bandFraction(centerMHz,widthMHz,rxMHz,bandwidthMHz){
  const distance=Math.abs(centerMHz-rxMHz);
  return Math.max(0,Math.min(1,bandwidthMHz/widthMHz,((widthMHz+bandwidthMHz)/2-distance)/widthMHz));
}
function atmosphereAt(rows,f){
  if(!rows.length)return [0,0];
  const j=lower(rows,0,0,1,rows.length,f);
  if(j<0||j===rows.length-1)return rows[Math.max(0,j)].slice(1);
  const a=rows[j],b=rows[j+1],k=(f-a[0])/(b[0]-a[0]);
  return [1,2].map(i=>a[i]+k*(b[i]-a[i]));
}
function directionalGain(p,which){
  const antenna=p[which+'Antenna'];
  check(!p[which+'AntennaId']||antenna,'Resolve the linked '+which.toUpperCase()+' antenna before evaluating this profile.');
  if(antenna)return mountedReader(antenna);
  const pattern=patternReader(p[which+'Pattern']);
  const peak=p[which+'GainDbi'],roll=p[which+'Roll'],offset=p[which+'Offset'],track=p[which+'Law']==='track';
  return (f,az,off)=>peak+pattern(az-roll,(track?0:off)+offset);
}
export function linkCalculator(raw){
  const p=normalizeLink(raw),tx=directionalGain(p,'tx'),rx=directionalGain(p,'rx');
  const txBlocks=obstructions(p.txAntenna?.obstructions),rxBlocks=obstructions(p.rxAntenna?.obstructions);
  function clearance(blocks,az,off){
    if(!blocks.length)return null;
    const r=Math.sin(off*rad);
    return rayMargin(blocks,[r*Math.cos(az*rad),r*Math.sin(az*rad),Math.cos(off*rad)]);
  }
  const coefficients=rainCoefficients(p.frequencyMHz/1000);
  const air=environmentReader(p.rfEnvironment,p,coefficients),polarization=polarizationReader(p,tx,rx);
  const modes=waveforms.filter(m=>p.waveform==='adaptive'||p.waveform===m[0]);
  const txPol=p.txAntenna?.polarization??p.txPol,rxPol=p.rxAntenna?.polarization??p.rxPol;
  const txTilt=p.txAntenna?.tiltDeg??p.txTilt,rxTilt=p.rxAntenna?.tiltDeg??p.rxTilt;
  const idealStatic=txPol==='linear'&&rxPol==='linear'?Math.cos((txTilt-rxTilt)*rad)**2:
    txPol===rxPol?1:txPol==='linear'||rxPol==='linear'?.5:0;
  const coupling=idealStatic+(1-idealStatic)*linear(-p.xpdDb);
  const staticDb=-db(Math.max(coupling,1e-30)),passive=p.service==='passive';
  const hw=receiverModel(p),source=p.electronics?.source,relay=p.electronics?.relay;
  const outsideTable=(a,f)=>!!a?.samples?.length&&(f<a.samples[0][0]||f>a.samples.at(-1)[0]);
  const txClamped=outsideTable(p.txAntenna,p.frequencyMHz);
  const feeder=linear(-p.rxLossDb),bandHz=hw.bandwidth;
  const receiverK=(1-feeder)*p.feederK+290*(linear(hw.nf)-1);
  const [extraClearDb,skyK]=atmosphereAt(p.atmosphere,p.frequencyMHz);
  const width=signalWidth(p),spectrum=shapeFor(source,width);
  const signals=p.signals.map((s,i)=>{
    const power=linear(s.powerDbw)*feeder;
    const overlap=transmittedFraction(shapeFor(null,s.widthMHz),hw.filter,s.frequencyMHz-p.rxMHz);
    const inputDbw=s.powerDbw-p.rxLossDb;
    const details={...s,id:'local:'+i,local:true,inputDbw,overlap,filteredDbw:overlap>0?inputDbw+db(overlap):null};
    return {start:s.start??-Infinity,end:s.end??Infinity,power,watts:power*overlap,details};
  });
  const amplifier=p.transmitter==='amplifier',driveDbw=db(p.txPowerW);
  const txDbw=amplifier?Math.min(p.txSatDbw,driveDbw+p.txGainDb):driveDbw;
  const backoffDb=amplifier?p.txSatDbw-txDbw:null;
  const frequency=p.frequencyMHz*1e6,sourceDbw=txDbw-p.txLossDb;
  return ({time,rangeKm,radialKmS,sourceProjectionKmS=0,elevation,txAz=0,rxAz=0,txOff=0,rxOff=0,txMount,rxMount,txMountReady,rxMountReady,heightKm=0,crosslink=false,
           visible=elevation>=0,groundAz=0,latitudeDeg,longitudeDeg,carriers,upstream,transmitTime=time,receiveTime=time,receiverOffsetHz=0},signalDb=0,thermalDb=0)=>{
    const weather=p.environment[lower(p.environment,0,0,1,p.environment.length,time)];
    const [,rain,clear,backgroundDbw]=weather??[time,p.rainRate,p.zenithDb,p.interferenceDbw];
    // Differentiate c (tr - tt) = |r_rx(tr) - r_tx(tt)| with respect to tr.
    const correction=p.dopplerModel==='lightTime'&&p.clock!=='simultaneous'?1-sourceProjectionKmS/299792.458:1;
    const dopplerHz=-frequency*radialKmS/(299792.458*correction);
    const txClock=p.txAntenna?.installation&&installedTiming(p.txAntenna.installation,transmitTime);
    const rxClock=p.rxAntenna?.installation&&installedTiming(p.rxAntenna.installation,receiveTime);
    const receiverClockHz=(rxClock?.offsetPpb??0)*p.rxMHz*.001;
    receiverOffsetHz+=receiverClockHz;
    const frequencyErrorHz=(source?source.offsetHz+(source.driftHzS?source.driftHzS*(time-source.epochMs)/1000:0):0)+
      (txClock?.offsetPpb??0)*p.frequencyMHz*.001;
    const installedDelayNs=(txClock?.rawNs??0)+(rxClock?.rawNs??0);
    const delayResidualNs=(txClock?.residualNs??0)+(rxClock?.residualNs??0);
    const clockDifferenceNs=(rxClock?.biasNs??0)-(txClock?.biasNs??0);
    const freeSpaceDb=2*db(4*Math.PI*rangeKm*frequency/299792.458);
    const deltaMHz=(dopplerHz+frequencyErrorHz)/1e6,rxFrequency=p.frequencyMHz+deltaMHz;
    const txGainDbi=tx(p.frequencyMHz,txAz,txOff,transmitTime,txMount),rxGainDbi=rx(rxFrequency,rxAz,rxOff,receiveTime,rxMount);
    const sin=Math.sin(rad*Math.max(0,elevation)),radius=6371+heightKm,h=Math.max(0,p.rainHeightKm-heightKm);
    const path=Math.min(rangeKm,Math.sqrt((radius*sin)**2+h*(2*radius+h))-radius*sin);
    const rainProjection=!crosslink&&(rain||p.rfEnvironment?.rain)?tx.rainProjection?.(p.frequencyMHz,txAz,txOff,transmitTime,txMount):undefined;
    const rainLoss=!crosslink&&rain?path*rainSpecific(coefficients,rain,elevation,txPol==='linear'?txTilt:45,rainProjection):0;
    const clearDb=crosslink?0:(clear+extraClearDb)/Math.max(.1,sin);
    const env=air?.({time,elevation,groundAz,latitudeDeg,longitudeDeg,heightKm,rangeKm,crosslink,frequencyMHz:p.frequencyMHz,rainProjection});
    const rainDb=rainLoss+(env?.rainStatDb??0);
    const {gasDb=0,cloudDb=0,scintillationDb=0,skyNoiseK=0,groupDelayNs=0,faradayDeg=0,blocked:horizon=false,limited=false,maskDeg=0}=env??{};
    const txMountClearance=clearance(txBlocks,txAz,txOff),rxMountClearance=clearance(rxBlocks,rxAz,rxOff);
    const structure=(txMountClearance??180)<=1e-10?'Transmit structure':(rxMountClearance??180)<=1e-10?'Receive structure':null;
    const driveHold=txMountReady===0?'Transmit drive unavailable':rxMountReady===0?'Receive drive unavailable':null;
    const blocked=horizon||!!structure||!!driveHold;
    const vector=polarization?.({time,transmitTime,receiveTime,txAz,txOff,rxAz,rxOff,txMount,rxMount,rxFrequency,faradayDeg});
    const polarizationDb=vector?.polarizationDb??staticDb,ideal=vector?.ideal??idealStatic;
    const eirpDbw=sourceDbw+txGainDbi;
    const powerDbw=eirpDbw+rxGainDbi-p.lossesDb-polarizationDb-freeSpaceDb-rainDb-clearDb-gasDb-cloudDb-scintillationDb+signalDb;
    const stationSky=(crosslink?0:skyK)+skyNoiseK;
    const noiseK=(hw.figure?feeder*(p.noiseK+stationSky)+receiverK:p.noiseK+feeder*stationSky)*linear(thermalDb);
    const thermal=1.380649e-23*noiseK,noiseDbw=db(thermal*bandHz),gainToTempDbK=rxGainDbi-p.rxLossDb-db(noiseK);
    let interference=linear(backgroundDbw),wideband=interference,contributions;
    const tunedMHz=p.rxMHz+receiverOffsetHz/1e6;
    for(const s of signals)if(time>=s.start&&time<s.end){
      let details=s.details;
      if(receiverOffsetHz){
        const overlap=transmittedFraction(shapeFor(null,details.widthMHz),hw.filter,details.frequencyMHz-tunedMHz);
        details={...details,overlap,filteredDbw:overlap>0?details.inputDbw+db(overlap):null};
      }
      interference+=s.power*details.overlap;wideband+=s.power;
      (contributions??=[]).push(details);
    }
    if(carriers?.length){
      const ids=new Set();
      for(const other of carriers){
        // A replay can supply a prior result's full contributor list. Local
        // signals have already been recomputed through this channel above.
        if(other.local||other.id&&ids.has(other.id))continue;
        if(other.id)ids.add(other.id);
        const inputDbw=other.powerDbw-p.rxLossDb;
        const shape=shapeFor(other.source,other.widthMHz);
        const overlap=transmittedFraction(shape,hw.filter,other.frequencyMHz-tunedMHz);
        const filteredDbw=overlap>0?inputDbw+db(overlap):null;
        (contributions??=[]).push({...other,inputDbw,overlap,filteredDbw});
        wideband+=linear(inputDbw);
        if(filteredDbw!=null)interference+=linear(filteredDbw);
      }
    }
    const input=powerDbw-p.rxLossDb;
    const offset=p.frequencyMHz-tunedMHz+deltaMHz;
    const tuneMHz=source?.model==='table'?
      Math.min(p.bandwidthMHz/2+offset+spectrum.lo,p.bandwidthMHz/2-offset-spectrum.hi):
      (p.bandwidthMHz-width)/2-Math.abs(offset);
    const overlap=spectrum.box&&hw.filter.box?bandFraction(offset,width,0,p.bandwidthMHz):
      transmittedFraction(spectrum,hw.filter,offset);
    const windowTime=p.rfSignalId?receiveTime:time;
    const within=windowTime>=(p.start??-Infinity)&&windowTime<(p.end??Infinity);
    const relayMode=relay?.mode??'none';
    const uplinkLost=relayMode==='analog'&&upstream&&upstream.sinrDb==null||
      relayMode==='regenerative'&&upstream&&!upstream.qualified;
    const active=visible&&within&&!blocked&&!uplinkLost;
    const passbandDbw=active&&overlap>0?input+db(overlap):null;
    const desired=passbandDbw==null?0:linear(passbandDbw);
    // Analog service refers upstream noise to the downstream signal power.
    // A regenerative relay instead compounds packet survival probabilities.
    const relayedNoise=relayMode==='analog'&&desired>0?desired/linear(upstream?.sinrDb??relay.upstreamCnrDb):0;
    interference+=relayedNoise;
    const totalInterferenceDbw=db(interference);
    const filtered=thermal*bandHz+interference+desired;
    const filteredDbw=db(filtered);
    const frontEndDbw=db(wideband+thermal*bandHz+relayedNoise+(active?linear(input):0));
    const {compressionDb,effectiveGainDb,adcNoiseDbw,headroom:overloadDb}=hw.values(frontEndDbw,filteredDbw);
    const quantized=adcNoiseDbw==null?0:linear(adcNoiseDbw);
    const disturbance=thermal*bandHz+interference+quantized;
    const totalInputDbw=db(disturbance+desired);
    const cn0=input-db(thermal),cin0=input-db(disturbance/bandHz);
    const snrDb=passbandDbw==null?null:passbandDbw-noiseDbw;
    const sinrDb=passbandDbw==null?null:passbandDbw-db(disturbance);
    const esNo=cin0-db(p.symbolsMbaud*1e6)+(overlap>0?db(overlap):0);
    const mode=modes.filter(m=>esNo>=m[2]+p.implementationDb).at(-1);
    const outputDbw=passbandDbw==null||overloadDb<0?null:passbandDbw+effectiveGainDb;
    const threshold=passive?p.minSnrDb:(mode??modes[0])[2]+p.implementationDb+db(p.symbolsMbaud*1e6/bandHz);
    const sensitivityDbw=Math.max(p.sensitivityDbw,db(disturbance)+threshold);
    const marginDb=passbandDbw==null?null:Math.min(passbandDbw-sensitivityDbw,overloadDb);
    const {bitErrorRate,packetErrorRate,failed}=passive?{bitErrorRate:null,packetErrorRate:null,failed:false}:hw.qualityAt(sinrDb,upstream);
    const reason=!within?'Outside profile window':!visible?(crosslink?'Earth occultation':'Below horizon'):
      limited?'Below atmosphere model range':blocked?(structure??driveHold??'Local horizon obstruction'):uplinkLost?'Previous hop unavailable':
      !crosslink&&elevation<p.minElevation?'Below elevation mask':(overlap===0||!passive&&tuneMHz<0)?'Outside receiver band':
      p.xpdDb===300&&ideal<1e-24?'Orthogonal polarization':overloadDb<0?'Receiver saturation':
      passbandDbw<p.sensitivityDbw?'Below minimum input':failed?'Packet error limit':
      (passive?sinrDb>=p.minSnrDb:!!mode)?null:
      snrDb>=threshold?'Interference':sinrDb+rainDb>=threshold?'Rain attenuation':
      passive?'Below signal threshold':'Insufficient symbol energy';
    const rawRate=reason||passive?0:mode[1]*p.symbolsMbaud;
    const rateMbps=relayMode==='regenerative'?Math.min(rawRate,upstream?.rateMbps??relay.upstreamMbps):rawRate;
    const goodputMbps=rateMbps*(1-(packetErrorRate??0));
    return {time,rangeKm,elevation,visible,active,dopplerHz,freeSpaceDb,txGainDbi,rxGainDbi,polarizationDb,rainDb,clearDb,
      powerDbw,cn0,cin0,esNo:passive?null:esNo,marginDb,tuneMHz,overlap,reason,qualified:reason?0:1,
      mode:reason?null:passive?'In band':mode[0],rateMbps,goodputMbps,bitErrorRate,packetErrorRate,
      txDbw,backoffDb,eirpDbw,noiseK,noiseDbw,gainToTempDbK,passbandDbw,snrDb,sinrDb,outputDbw,overloadDb,sensitivityDbw,
      backgroundDbw,totalInterferenceDbw,totalInputDbw,frontEndDbw,filteredDbw,compressionDb,effectiveGainDb,adcNoiseDbw,
      noiseBandwidthHz:bandHz,frequencyErrorHz,gasDb,cloudDb,scintillationDb,skyNoiseK,groupDelayNs,faradayDeg,maskDeg,
      installedDelayNs,delayResidualNs,clockDifferenceNs,receiverClockHz,timeTagBiasNs:clockDifferenceNs+delayResidualNs,
      timingCalibrated:txClock||rxClock?Number((!txClock||txClock.status==='valid')&&(!rxClock||rxClock.status==='valid')):null,
      blocked,txMountClearance,rxMountClearance,limited,calibrationClamped:hw.extrapolated||txClamped||outsideTable(p.rxAntenna,rxFrequency),
      relayedNoiseDbw:relayedNoise?db(relayedNoise):null,carriers:contributions,upstream};
  };
}
