// Meridian controlled calibration bench. The response is axisymmetric.
// Validation observations are never put in the interpolation grid.
const check=(ok,msg)=>{if(!ok)throw RangeError(msg);};
const header='split,signalMHz,angleDeg,gainDbi,delayNs,sigmaNs';
const path=(delayNs,jitterNs,thermalNsPerK)=>({delayNs,calibratedNs:delayNs,jitterNs,thermalNsPerK});
const branch=['trunk','gnss','navigation','payload'];
export const calibrationChoices={
  responseModel:['Analytic','Example','Imported'],delayCorrection:['Fixed','Table'],
  monitorMode:['Off','Monitor','Reject','Exclude'],
  faultSlot:['First tracked',...Array.from('ABCDEF',a=>[1,2,3,4].map(i=>a+i)).flat()]
};
export function calibrationDefaults(){
  return {
    distribution:{enabled:false,trunk:path(4,.15,.002),gnss:path(7,.35,.01),
      navigation:path(8,.2,.006),payload:path(15,.5,.02)},
    integrity:{monitorMode:'Off',falseAlarmPct:.01,requireRedundancy:true,
      faultEnabled:false,faultSlot:'First tracked',faultStartS:300,faultDurationS:120,
      codeFaultM:75,rateFaultMps:1.5},
    response:{responseModel:'Analytic',delayCorrection:'Fixed',tiltDeg:0,azimuthDeg:0,
      testArticle:'',responseCsv:''}
  };
}
const defaults=calibrationDefaults();
export function validateCalibration(c){
  const d=c.distribution??defaults.distribution,i=c.integrity??defaults.integrity,r=c.response??defaults.response;
  check(typeof d.enabled==='boolean','Enable or disable clock distribution.');
  for(const key of branch){
    const a=d[key];
    check(Object.keys(defaults.distribution[key]).every(k=>Number.isFinite(a?.[k]))&&
      a.jitterNs>=0&&a.delayNs>=0&&a.calibratedNs>=0,'Check clock distribution settings for '+key+'.');
  }
  check(typeof i.requireRedundancy==='boolean'&&typeof i.faultEnabled==='boolean','Set the GNSS integrity controls.');
  check(i.falseAlarmPct>0&&i.falseAlarmPct<100,'Use a false alarm percentage strictly between zero and 100.');
  check(i.faultStartS>=0&&i.faultDurationS>0,'Enter a nonnegative GNSS fault onset and positive duration.');
  check(r.tiltDeg>=0&&r.tiltDeg<=180&&Math.abs(r.azimuthDeg)<=360,'Check the payload antenna angles.');
  check(typeof r.responseCsv==='string'&&typeof r.testArticle==='string','Enter a calibration article and plain CSV data.');
  const grid=compileResponse(c);
  if(grid)check(bracket(grid.frequencies,c.receiver.signalMHz),'Carrier outside the measured response. Choose a frequency within the table.');
}

export function exampleResponseCsv(){
  // Invented fixture values for the reproducible example. Never flag them as measured flight hardware.
  return [header,
    'fit,2000,0,5.1,12,0.4','fit,2000,30,4.5,12.4,0.5','fit,2000,60,2.4,14,0.8',
    'fit,2000,90,-4.3,18,1.2','fit,2000,180,-19,22,2.5',
    'fit,2400,0,5.3,11.8,0.4','fit,2400,30,4.6,12.2,0.5','fit,2400,60,2,13.8,0.8',
    'fit,2400,90,-5,18.2,1.2','fit,2400,180,-20,23,2.5',
    'test,2200,15,4.96,12.18,0.5','test,2200,45,3.56,13.32,0.6','test,2200,75,-1.1,16.4,1'
  ].join('\n')+'\n';
}
function bracket(axis,x){
  if(x<axis[0]||x>axis.at(-1))return null;
  let a=0,b=axis.length-1;
  while(b-a>1){
    const mid=Math.floor((a+b)/2);
    if(x>=axis[mid])a=mid;
    else b=mid;
  }
  return [a,b,a===b?0:(x-axis[a])/(axis[b]-axis[a])];
}
export function validateResponseCsv(text){
  check(typeof text==='string'&&text.trim(),'Load a response CSV for the imported antenna.');
  const [head,...lines]=text.trim().split(/\r?\n/);
  check(head.trim()===header,'Use CSV header '+header+'.');
  const fit=new Map(),tests=[],rows=[],keys=new Set();
  const numeric=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  for(let i=0;i<lines.length;i++){
    const [split,...values]=lines[i].split(',').map(s=>s.trim());
    const at=' on response CSV line '+(i+2)+'.';
    check((split==='fit'||split==='test')&&values.length===5&&values.every(v=>numeric.test(v)&&Number.isFinite(Number(v))),
      'Use fit or test and five finite numbers'+at);
    const [signalMHz,angleDeg,gainDbi,delayNs,sigmaNs]=values.map(Number);
    check(signalMHz>0&&angleDeg>=0&&angleDeg<=180&&Math.abs(gainDbi)<=500&&sigmaNs>=0,
      'Check positive MHz, 0 to 180 degrees, gain and nonnegative uncertainty'+at);
    const row={split,signalMHz,angleDeg,gainDbi,delayNs,sigmaNs},key=signalMHz+'/'+angleDeg;
    check(!keys.has(key),'Duplicate or shared fit/test coordinate'+at);
    keys.add(key);rows.push(row);
    if(split==='test'){tests.push(row);continue;}
    if(!fit.has(signalMHz))fit.set(signalMHz,new Map());
    fit.get(signalMHz).set(angleDeg,row);
  }
  check(fit.size,'Add fit data to the response CSV.');
  const frequencies=[...fit.keys()].sort((a,b)=>a-b);
  const angles=[...fit.get(frequencies[0]).keys()].sort((a,b)=>a-b);
  check(angles.length>=2,'Supply two or more distinct response angles per frequency.');
  for(const slice of fit.values())check(slice.size===angles.length&&angles.every(a=>slice.has(a)),
    'Each fit frequency needs the same set of angles.');
  for(const t of tests)check(bracket(angles,t.angleDeg)&&bracket(frequencies,t.signalMHz),
    'Keep response test frequencies and angles inside the fitted grid.');
  const table=frequencies.map(f=>angles.map(a=>fit.get(f).get(a)));
  return {frequencies,angles,table,rows};
}
export function compileResponse(config){
  const c=config.response;
  if(!c||c.responseModel==='Analytic')return null;
  return validateResponseCsv(c.responseModel==='Example'?exampleResponseCsv():c.responseCsv);
}
export function interpolateResponse(grid,mhz,angle){
  // Allow round-off in the orientation transform exactly at a tabulated angle.
  const x=angle<grid.angles[0]&&angle>grid.angles[0]-1e-9?grid.angles[0]:
    angle>grid.angles.at(-1)&&angle<grid.angles.at(-1)+1e-9?grid.angles.at(-1):angle;
  const u=bracket(grid.frequencies,mhz),v=bracket(grid.angles,x);
  if(!u||!v)return null;
  const mix=(a,b,f)=>a+(b-a)*f;
  const result={};
  for(const k of ['gainDbi','delayNs','sigmaNs']){
    const sample=i=>mix(grid.table[i][v[0]][k],grid.table[i][v[1]][k],v[2]);
    result[k]=mix(sample(u[0]),sample(u[1]),u[2]);
  }
  return result;
}
export function responseEvidence(config,epoch){
  const grid=compileResponse(config),c=config.response??defaults.response;
  let n=0,gain2=0,delay2=0,covered=0;
  const rows=grid?.rows.map(r=>{
    const p=interpolateResponse(grid,r.signalMHz,r.angleDeg);
    const gainResidualDb=r.gainDbi-p.gainDbi,delayResidualNs=r.delayNs-p.delayNs;
    const inside95=Math.abs(delayResidualNs)<=1.95996398454*Math.hypot(p.sigmaNs,r.sigmaNs);
    if(r.split==='test'){n++;gain2+=gainResidualDb**2;delay2+=delayResidualNs**2;covered+=+inside95;}
    return {...r,predictedGainDbi:p.gainDbi,predictedDelayNs:p.delayNs,predictedSigmaNs:p.sigmaNs,
      gainResidualDb,delayResidualNs,inside95:r.split==='test'?inside95:null};
  })??[];
  const summary={responseModel:c.responseModel,responseArticle:c.responseModel==='Example'?'Synthetic example':c.testArticle,
    responseFit:rows.length-n,responseTests:n,responseGainRmsDb:n?Math.sqrt(gain2/n):null,
    responseDelayRmsNs:n?Math.sqrt(delay2/n):null,responseContainmentPct:n?100*covered/n:null,
    selectedAngleDeg:epoch?.responseAngleDeg??null,selectedGainDbi:epoch?.responseGainDbi??null,
    selectedDelayNs:epoch?.responseResidualNs??null,selectedTagSigmaNs:epoch?.rfTagSigmaNs??null};
  return {rows,summary};
}

// Each timestamp edge sees the same stochastic trunk draw. Receiver and
// processor branches have independent additive edge jitter. Signed errors
// are in the local readout convention (tag minus reference).
export function distribute(c,s,x,dt,draw){
  const d=c.distribution;
  if(!d?.enabled)return null;
  const output={};
  const last=s.pathThermal??{};
  s.pathThermal={};
  for(const k of branch){
    const a=d[k],temp=k==='payload'?(x.receiverK??x.temperatureK):x.temperatureK;
    const thermal=a.thermalNsPerK*(temp-c.clock.referenceK),bias=a.delayNs-a.calibratedNs+thermal;
    s.pathThermal[k]=thermal;
    output[k]={bias,error:bias+a.jitterNs*draw(),variance:a.jitterNs**2,
      slope:dt&&last[k]!=null?(thermal-last[k])/dt:0};
  }
  return {...output,crossTime:0,crossRate:0};
}
export function calibrationEvidence(c,epoch){
  const result=responseEvidence(c,epoch);
  const timingEvidence=c.distribution?.enabled?branch.map(k=>({path:k,...c.distribution[k],
    epochS:epoch?.sampleS??null,errorNs:epoch?.[k+'PathNs']??null,
    biasNs:epoch?.[k+'PathBiasNs']??null,ratePpb:epoch?.[k+'PathRatePpb']??null} )):[];
  return {summary:result.summary,responseEvidence:result.rows,timingEvidence};
}

// Under the nominal linearized model two independently weighted sets of
// N code and N range-rate measurements each estimate four nuisance terms.
// The upper-tail probability for even degrees of freedom is a finite sum.
export function gnssStatistic(obs){
  const nu=obs.length-4;
  if(nu<=0)return {statistic:null,degrees:0,tailPct:null};
  let sum=0;
  for(const o of obs)sum+=(o.codeResidualM/o.codeSigmaM)**2+(o.rateResidualMps/o.rateSigmaMps)**2;
  const v=sum/2;
  let term=Math.exp(-v),tail=term;
  if(term>0)for(let k=1;k<nu;k++){term*=v/k;tail+=term;}
  return {statistic:sum,degrees:nu*2,tailPct:100*Math.min(1,tail)};
}
// Gate only after a successful, overdetermined solution. The re-solve
// callback gets one possible exclusion at a time and sees no fault IDs.
export function screenFix(integrity,nav,reSolve){
  const test={gnssAlert:false,gnssExcluded:'',gnssBlocked:false,gnssStatistic:null,gnssDegrees:0,
    gnssTailPct:null,gnssAfterPct:null,gnssStatus:'Off',gnssTest:false};
  if(!integrity||integrity.monitorMode==='Off')return {nav,test};
  if(!nav.available){test.gnssStatus='No fix';return {nav,test};}
  const {statistic,degrees,tailPct}=gnssStatistic(nav.observations);
  const alert=degrees>0&&tailPct<integrity.falseAlarmPct;
  Object.assign(test,{gnssTest:degrees>0,gnssStatistic:statistic,gnssDegrees:degrees,gnssTailPct:tailPct,
    gnssAlert:alert,gnssStatus:!degrees?'No redundancy':alert?'Residual alert':'Consistent'});
  if(integrity.monitorMode==='Monitor'||(!degrees&&!integrity.requireRedundancy)||degrees&&!alert)return {nav,test};
  if(alert&&integrity.monitorMode==='Exclude'&&nav.observations.length>=6){
    const survivors=[];
    for(const o of nav.observations){
      const candidate=reSolve(o.id);
      if(!candidate.available)continue;
      const post=gnssStatistic(candidate.observations);
      if(post.tailPct>=integrity.falseAlarmPct)survivors.push({candidate,post,id:o.id});
    }
    if(survivors.length===1){
      const {candidate,post,id}=survivors[0];
      Object.assign(test,{gnssStatus:'Excluded '+id,gnssAfterPct:post.tailPct,gnssExcluded:id});
      return {nav:candidate,test};
    }
    test.gnssStatus=survivors.length?'Ambiguous exclusion':'No consistent exclusion';
  }
  test.gnssBlocked=true;
  return {nav:{...nav,available:false,reason:test.gnssStatus},test};
}
