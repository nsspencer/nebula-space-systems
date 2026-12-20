// Spectra use frequency offsets in MHz. Integrals are powers, never field voltages.
// The default rectangular pair stays on the original constant-time overlap path.
const check=(ok,message)=>{if(!ok)throw Error(message)};
const watts=db=>10**(db/10);
const db=w=>10*Math.log10(w);
function number(x,def,a,b,key){
  x??=def;
  check(Number.isFinite(x)&&x>=a&&x<=b,key+' must be between '+a+' and '+b+'.');return x;
}
function array(rows,name,ranges){
  rows??=[];
  check(Array.isArray(rows)&&rows.length<=2048,name+' accepts up to 2,048 numeric rows.');
  return rows.map((r,i)=>{
    check(Array.isArray(r)&&r.length===ranges.length,name+' needs '+ranges.length+' fields in row '+(i+1)+'.');
    return r.map((v,j)=>number(v,NaN,...ranges[j],name+' row '+(i+1)+', column '+(j+1)));
  });
}
function ordered(rows,name,ranges){
  const data=array(rows,name,ranges);
  check(data.length!==1&&data.every((r,i)=>!i||r[0]>data[i-1][0]),name+' needs at least two rows in increasing order, or an empty table.');
  return data;
}
export const sourceModels={rect:'Rectangular',cosine:'Raised cosine',gaussian:'Gaussian',table:'Measured PSD · CSV'};
export const filterModels={rect:'Rectangular',butterworth:'Butterworth',cosine:'Raised cosine',gaussian:'Gaussian',table:'Measured response · CSV'};
export const relayModes={none:'Direct',analog:'Analog · bent pipe',regenerative:'Regenerative'};
export function normalizeElectronics(raw){
  if(raw==null)return;
  check(typeof raw==='object'&&!Array.isArray(raw),'Check the radio electronics settings.');
  const {source:s={},filter:f={},receiver:r={},quality:q={},relay:h={}}=raw;
  const response=(spec,title,models)=>{
    const model=spec.model??'rect';
    check(Object.hasOwn(models,model),'Choose a '+title+' shape.');
    const points=ordered(spec.points,title,[[ -1e9,1e9],[-300,100]]);
    if(model==='table')check(points.length>=2,title+' requires offset in kHz and response in dB.');
    return {model,points,rolloff:number(spec.rolloff,.25,0,1,title+' roll-off')};
  };
  const source={...response(s,'Signal',sourceModels),offsetHz:number(s.offsetHz,0,-1e8,1e8,'Clock offset'),
    driftHzS:number(s.driftHzS,0,-1e5,1e5,'Clock drift'),
    epochMs:s.epochMs??null};
  check(source.epochMs==null||Number.isSafeInteger(source.epochMs)&&Math.abs(source.epochMs)<8640000000000000,'Choose a valid clock reference epoch.');
  check(!source.driftHzS||source.epochMs!=null,'Enter a UTC epoch for the signal clock drift.');
  const filter={...response(f,'Receiver filter',filterModels),order:number(f.order,4,2,16,'Butterworth order')};
  check(Number.isInteger(filter.order),'Use an integer Butterworth order.');
  const nullable=(n,lo,hi,k)=>n==null?null:number(n,0,lo,hi,k);
  const receiver={
    stages:array(r.stages,'Receiver cascade',[[-120,200],[0,120]]),
    calibration:ordered(r.calibration,'Receiver calibration',[[.001,1e6],[-180,250],[0,120]]),
    curve:ordered(r.curve,'Compression curve',[[-500,100],[0,250]]),
    adcBits:number(r.adcBits,0,0,32,'ADC bits'),fullScaleDbw:number(r.fullScaleDbw,0,-300,100,'ADC full scale'),
    sampleRateMHz:number(r.sampleRateMHz,20,.000001,1e6,'ADC complex sampling rate'),
    p1dBDbw:nullable(r.p1dBDbw,-400,100,'Input P1dB'),
    agcTargetDbw:nullable(r.agcTargetDbw,-400,100,'AGC target'),
    prefilter:r.prefilter??false
  };
  check(typeof receiver.prefilter==='boolean','Choose how to evaluate overload.');
  check(Number.isInteger(receiver.adcBits)&&receiver.adcBits!==1,'Use 2–32 effective bits, or 0 to disable the ADC.');
  check(receiver.stages.length<=24,'Receiver cascade supports up to 24 stages.');
  check(!receiver.calibration.length||!receiver.stages.length,'Use a measured receiver sweep or a stage cascade.');
  check(!receiver.curve.length||receiver.p1dBDbw==null,'Use the compression curve or a P1dB model.');
  check(receiver.curve.every((a,i)=>!i||a[1]>=receiver.curve[i-1][1]),'Compression loss must not decrease with power.');
  const quality={ber:ordered(q.ber,'Bit error curve',[[-500,500],[0,1]]),
    packetBits:number(q.packetBits,8192,1,1e9,'Packet size'),maxPer:number(q.maxPer,1,0,1,'Maximum packet error rate')};
  check(Number.isInteger(quality.packetBits),'Use a whole number of bits per packet.');
  check(quality.ber.every((v,i)=>!i||v[1]<=quality.ber[i-1][1]),'Bit error probability must not increase as C/(N+I) rises.');
  const relay={mode:h.mode??'none',upstreamCnrDb:number(h.upstreamCnrDb,30,-300,300,'Upstream C/(N+I)'),
    upstreamPer:number(h.upstreamPer,0,0,1,'Upstream packet error rate'),
    upstreamMbps:number(h.upstreamMbps,1,0,1e9,'Upstream data rate')};
  check(Object.hasOwn(relayModes,relay.mode),'Choose a relay type.');
  return {source,filter,receiver,quality,relay};
}

function locate(rows,x,key){
  let lo=0,hi=rows.length-1;
  while(lo+1<hi){
    const j=(lo+hi)>>1;
    if((key==null?rows[j]:rows[j][key])<=x)lo=j;else hi=j;
  }
  return lo;
}
function interp(rows,x,i,log=false){
  const j=locate(rows,x,0),a=rows[j],b=rows[j+1],k=Math.max(0,Math.min(1,(x-a[0])/(b[0]-a[0])));
  if(log&&a[i]>0&&b[i]>0)return Math.exp((1-k)*Math.log(a[i])+k*Math.log(b[i]));
  return a[i]*(1-k)+b[i]*k;
}

// Power transfer functions are piecewise linear between knots, zero beyond
// the recorded domain. Their product has an exact quadratic segment integral.
const shapes=new WeakMap();
export function shapeFor(spec,width){
  if(!spec?.model||spec.model==='rect'||spec.model==='cosine'&&spec.rolloff===0)return {box:true,lo:-width/2,hi:width/2,area:width};
  const cached=shapes.get(spec);
  if(cached&&cached.width===width)return cached;
  const x=[],y=[];
  if(spec.model==='table'){
    const peak=Math.max(...spec.points.map(r=>r[1]));
    for(const [off,level] of spec.points){x.push(off/1000);y.push(watts(level-peak));}
  }else{
    const pos=[[0,1]];
    if(spec.model==='cosine'){
      const rolloff=spec.rolloff??.25,a=(1-rolloff)/(1+rolloff);
      if(a>0)pos.push([a,1]);
      for(let j=1;j<=96;j++)pos.push([a+(1-a)*j/96,.5*(1+Math.cos(Math.PI*j/96))]);
    }else if(spec.model==='gaussian'){
      for(let j=1;j<=240;j++)pos.push([j/40,2**(-((j/40)**2))]);
    }else{
      const order=spec.order??4;
      for(let i=-178;i<=178;i++){
        const u=Math.exp(i/(20*order));
        pos.push([u,1/(1+u**(2*order))]);
      }
    }
    for(let j=pos.length-1;j>0;j--){x.push(-width/2*pos[j][0]);y.push(pos[j][1]);}
    for(const [offset,power] of pos){x.push(width/2*offset);y.push(power);}
  }
  let area=0;
  const slope=[];
  for(let i=1;i<x.length;i++){
    const dx=x[i]-x[i-1];
    check(dx>0,'Spectral offsets are too close for floating point precision.');
    area+=(y[i]+y[i-1])*.5*dx;
    slope.push((y[i]-y[i-1])/dx);
  }
  const shape={width,x,y,slope,area,lo:x[0],hi:x.at(-1)};
  shapes.set(spec,shape);return shape;
}

export function transmittedFraction(signal,receiver,offset,start=-Infinity,end=Infinity){
  // Integration coordinates are centered on the transmitter. Offset is Tx minus Rx.
  const lo=Math.max(start,signal.lo,receiver?receiver.lo-offset:-Infinity);
  const hi=Math.min(end,signal.hi,receiver?receiver.hi-offset:Infinity);
  if(!(hi>lo))return 0;
  if(signal.box&&(!receiver||receiver.box))return Math.min(1,(hi-lo)/signal.area);
  const a=signal.box?null:signal,b=receiver?.box?null:receiver;
  let i=a?locate(a.x,lo):0,j=b?locate(b.x,lo+offset):0,area=0;
  for(let u=lo;u<hi;){
    const ax=a?a.x[i+1]:Infinity,bx=b?b.x[j+1]-offset:Infinity;
    const next=Math.min(ax,bx,hi);
    if(next>u){
      const da=a?a.slope[i]:0,db=b?b.slope[j]:0,dx=next-u;
      const av=a?a.y[i]+da*(u-a.x[i]):1,bv=b?b.y[j]+db*(u+offset-b.x[j]):1;
      area+=dx*(av*bv+dx*(.5*(av*db+bv*da)+dx*da*db/3));
      u=next;
    }
    if(ax<=next)i++;
    if(bx<=next)j++;
  }
  return Math.min(1,Math.max(0,area/signal.area));
}

export function receiverModel(p){
  const {receiver:r,quality,relay}=p.electronics??{};
  let gain=p.gainDb,nf=p.noiseFigureDb,extrapolated=false;
  if(r?.calibration.length){
    const sweep=r.calibration;
    gain=interp(sweep,p.rxMHz,1);nf=interp(sweep,p.rxMHz,2);
    extrapolated=p.rxMHz<sweep[0][0]||p.rxMHz>sweep.at(-1)[0];
  }else if(r?.stages.length){
    let F=1;
    gain=0;
    for(const [g,fig] of r.stages){
      F+=(watts(fig)-1)/watts(gain);
      gain+=g;
      check(Math.abs(gain)<=300,'Check stage gains. The cumulative response exceeds 300 dB.');
    }
    nf=db(F);
  }
  const figure=!!(r?.calibration.length||r?.stages.length)||p.noiseModel==='figure';
  const filter=shapeFor(p.electronics?.filter,p.bandwidthMHz);
  const bandwidth=filter.area*1e6;
  if(r?.adcBits)check(r.sampleRateMHz*1e6>=bandwidth,'Complex ADC sampling rate must cover the equivalent noise bandwidth.');
  function values(front,filtered){
    const input=r?.prefilter?front:filtered;
    let compressionDb=0;
    if(r?.curve.length)compressionDb=interp(r.curve,input,1);
    else if(r?.p1dBDbw!=null)compressionDb=5*Math.log10(1+(10**.2-1)*10**((input-r.p1dBDbw)/5));
    const gainDb=Math.min(gain-compressionDb,(r?.agcTargetDbw??Infinity)-filtered);
    const adcHeadroom=r?.adcBits?r.fullScaleDbw-gainDb-filtered:Infinity;
    // Ideal uniform converter, white quantization error over complex sample bandwidth.
    const adcNoiseDbw=r?.adcBits?r.fullScaleDbw-gainDb-6.020599913* r.adcBits-1.76091259+
      db(bandwidth/(r.sampleRateMHz*1e6)):null;
    return {compressionDb,effectiveGainDb:gainDb,adcNoiseDbw,
      headroom:Math.min(adcHeadroom,p.overloadDbw-input)};
  }
  function qualityAt(sinr,upstream){
    let ber=null,per=null;
    const errors=quality?.ber;
    if(errors?.length&&sinr!=null){
      ber=interp(errors,sinr,1,true);
      per=-Math.expm1(quality.packetBits*Math.log1p(-ber));
    }
    if(relay?.mode==='regenerative'&&sinr!=null){
      const loss=upstream?upstream.packetErrorRate??0:relay.upstreamPer;
      per=1-(1-(per??0))*(1-loss);
    }
    return {bitErrorRate:ber,packetErrorRate:per,failed:per!=null&&per>quality.maxPer};
  }
  return {filter,bandwidth,values,qualityAt,nf,gain,figure,extrapolated};
}
