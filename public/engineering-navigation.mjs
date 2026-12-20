// Loosely coupled orbital navigation in rotating ECEF axes. The filter has
// no access to the scenario, ephemeris or truth. All units here are SI.
const MU=398600441800000,OMEGA=7.29211514670698e-5,J2=1.08262668e-3,RE=6378137;
const N=9,nn=N*N;
const finite3=a=>a?.length===3&&a.every(Number.isFinite);
const check=(ok,msg)=>{if(!ok)throw RangeError(msg);};
const zeros=n=>Array(n).fill(0);
const identity=()=>{const m=zeros(nn);for(let i=0;i<nn;i+=N+1)m[i]=1;return m;};
const mag=(x,i=0)=>Math.hypot(x[i],x[i+1],x[i+2]);
const sigma=(p,j=0)=>Math.sqrt(Math.max(0,p[j*10]+p[j*10+10]+p[j*10+20]));
export const navigationChoices={filterGravity:['two body','J2']};
export function defaultNavigation(){
  return {enabled:true,filterGravity:'two body',smoothing:true,smoothingWindowS:3600,
    integrationStepS:15,maxCoastS:300,reacquireS:900,measurementScale:1,
    positionFloorM:.02,velocityFloorMps:.001,accelerationNoiseMpsRootS:.002,
    initialBiasMps2:.0005,biasWalkMps2RootS:.00001,innovationLimit:30,
    protectionSigma:3,alertLimitM:100,clockLimitNs:250};
}
export function validateNavigation(c){
  for(const [key,value] of Object.entries(defaultNavigation())){
    if(typeof value==='number')check(Number.isFinite(c?.[key])&&c[key]>=0,'Check navigation filter '+key+'.');
    if(typeof value==='boolean')check(typeof c?.[key]==='boolean','Set navigation filter '+key+'.');
  }
  check(navigationChoices.filterGravity.includes(c.filterGravity),'Choose a navigation force model.');
  check(c.integrationStepS>=.001&&c.integrationStepS<=60,'Choose a navigation integration step between 0.001 and 60 s.');
  check(c.reacquireS>=c.maxCoastS,'Reset time must cover the allowed coast.');
  check(c.measurementScale>0&&c.protectionSigma>0&&c.alertLimitM>0&&c.clockLimitNs>0,
    'Use positive observation scale, protection multiplier and integrity limits.');
  return c;
}
export function createNavigation(c=defaultNavigation()){
  validateNavigation(c);
  return {t:null,x:null,p:null,acceptedAt:null,delta:[0,0,0],history:[],rows:[],total:0,
    valid:0,integrity:0,rejections:0,fixes:0,maxCoast:0,coast:0,resets:0};
}
function mat(a,b,transpose=false){
  const m=zeros(nn);
  for(let i=0;i<nn;i+=N)for(let k=0;k<N;k++){
    const x=a[i+k];
    if(!x)continue;
    const offset=transpose?k:N*k;
    for(let j=0;j<N;j++)m[i+j]+=x*b[offset+(transpose?N*j:j)];
  }
  return m;
}
function symmetric(m){
  for(let i=0;i<N;i++){
    for(let j=0;j<i;j++)m[i*N+j]=m[j*N+i]=(m[i*N+j]+m[j*N+i])/2;
    m[i*10]=Math.max(1e-24,m[i*10]);
  }
  return m;
}
function chol(m,size){
  const l=zeros(size*size);
  for(let i=0;i<size;i++)for(let j=0;j<=i;j++){
    let v=m[i*size+j];
    for(let k=0;k<j;k++)v-=l[i*size+k]*l[j*size+k];
    if(i===j){
      check(v>0&&Number.isFinite(v),'Navigation covariance is not positive definite. Check the supplied measurement covariance.');
      l[i*size+j]=Math.sqrt(v);
    }else l[i*size+j]=v/l[j*size+j];
  }
  return l;
}
// Joint RK4 derivatives of (r,v,acceleration bias) and the 9x9 state
// transition matrix. The gravity gradient includes the optional J2 term.
function derivative(u,j2,control){
  const d=new Float64Array(N+nn);
  const x=u[0],y=u[1],z=u[2],r2=x*x+y*y+z*z,z2=z*z/r2;
  check(r2>1e10&&Number.isFinite(r2),'The navigation orbit diverged. Shorten the coast or check the receiver state.');
  const a=MU/(r2*Math.sqrt(r2)),j=j2*1.5*a*RE*RE/r2,k=-a+j*(5*z2-1),kz=k-2*j;
  const e=k+OMEGA**2,w=2*OMEGA;
  d[0]=u[3];d[1]=u[4];d[2]=u[5];
  d[3]=e*x+w*u[4]+u[6]+control[0];
  d[4]=e*y-w*u[3]+u[7]+control[1];
  d[5]=kz*z+u[8]+control[2];
  const h=(3*a+5*j*(1-7*z2))/r2,l=h+10*j/r2;
  const gxx=e+h*x*x,gxy=h*x*y,gxz=l*x*z,gyy=e+h*y*y,gyz=l*y*z,gzz=kz+(l+10*j/r2)*z*z;
  for(let i=N;i<2*N;i++){
    const p=u[i],q=u[i+9],r=u[i+18];
    d[i]=u[i+27];d[i+9]=u[i+36];d[i+18]=u[i+45];
    d[i+27]=gxx*p+gxy*q+gxz*r+w*u[i+36]+u[i+54];
    d[i+36]=gxy*p+gyy*q+gyz*r-w*u[i+27]+u[i+63];
    d[i+45]=gxz*p+gyz*q+gzz*r+u[i+72];
  }
  return d;
}
function advance(x,p,dt,c,delta){
  const steps=Math.ceil(dt/c.integrationStepS),h=dt/steps,j=c.filterGravity==='J2'?J2:0;
  const control=delta.map(v=>v/dt);
  let f=null;
  const qa=c.accelerationNoiseMpsRootS**2,qb=c.biasWalkMps2RootS**2;
  const rr=qa*h**3/3+qb*h**5/20,rv=qa*h*h/2+qb*h**4/8,rb=qb*h**3/6;
  const vv=qa*h+qb*h**3/3,vb=qb*h*h/2,bb=qb*h;
  const u=new Float64Array(N+nn),v=new Float64Array(N+nn);
  u.set(x);
  function stage(d,scale){
    for(let i=0;i<u.length;i++)v[i]=u[i]+scale*d[i];
    return derivative(v,j,control);
  }
  for(let step=0;step<steps;step++){
    u.set(identity(),N);
    const a=derivative(u,j,control),b=stage(a,h/2),d=stage(b,h/2),g=stage(d,h);
    for(let i=0;i<u.length;i++)u[i]+=h*(a[i]+2*b[i]+2*d[i]+g[i])/6;
    const phi=Array.from(u.subarray(N));
    f=f?mat(phi,f):phi;
    p=mat(mat(phi,p),phi,true);
    // Exact integrated covariance per axis for locally constant acceleration
    // spectral density and a random walk in the residual acceleration bias.
    for(let i=0;i<=20;i+=10){
      p[i]+=rr;p[i+3]+=rv;p[i+27]+=rv;p[i+6]+=rb;p[i+54]+=rb;
      p[i+30]+=vv;p[i+33]+=vb;p[i+57]+=vb;p[i+60]+=bb;
    }
    symmetric(p);
  }
  return {x:Array.from(u.subarray(0,N)),p,f};
}
function measurement(c,fix,t,clock){
  if(!fix||fix.t!==t)return null;
  check(finite3(fix.position)&&finite3(fix.velocity)&&mag(fix.position)>6e6,'Use GNSS fixes in ECEF metres and metres per second.');
  const m=zeros(nn),r=c.measurementScale**2;
  for(const key of ['positionCovariance','velocityCovariance']){
    const q=fix[key],offset=key==='positionCovariance'?0:3;
    check(q?.length===3&&q.every(finite3),'Provide GNSS position and velocity covariance blocks.');
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      check(Math.abs(q[i][j]-q[j][i])<1e-8*Math.max(1,Math.abs(q[i][j])),'GNSS covariance must be symmetric.');
      let v=q[i][j]*r;
      if(!offset)v+=fix.velocity[i]*fix.velocity[j]*(clock*1e-9)**2;
      if(i===j)v+=Math.max(1e-18,(offset?c.velocityFloorMps:c.positionFloorM)**2);
      m[(i+offset)*N+j+offset]=v;
    }
  }
  m[60]=m[70]=m[80]=Math.max(1e-20,c.initialBiasMps2**2);
  chol(m,N);
  return {x:[...fix.position,...fix.velocity,0,0,0],p:m};
}
function correct(pred,obs,c){
  const covariance=zeros(36);
  for(let i=0;i<6;i++)for(let j=0;j<6;j++)covariance[i*6+j]=pred.p[i*N+j]+obs.p[i*N+j];
  const l=chol(covariance,6),white=zeros(6),a=zeros(6*N);
  let nis=0;
  // Whiten the innovation and cross-covariance with the same triangular
  // factor. This avoids explicit inversion of a mixed-unit innovation matrix.
  for(let i=0;i<6;i++){
    let v=obs.x[i]-pred.x[i];
    for(let j=0;j<i;j++)v-=l[i*6+j]*white[j];
    white[i]=v/l[i*7];nis+=white[i]**2;
    for(let k=0;k<N;k++){
      let y=pred.p[i*N+k];
      for(let j=0;j<i;j++)y-=l[i*6+j]*a[j*N+k];
      a[i*N+k]=y/l[i*7];
    }
  }
  if(c.innovationLimit&&nis>c.innovationLimit)return {rejected:true,nis,x:pred.x,p:pred.p};
  const x=pred.x.slice(),p=pred.p.slice();
  for(let i=0;i<N;i++){
    for(let k=0;k<6;k++)x[i]+=a[k*N+i]*white[k];
    for(let j=0;j<N;j++)for(let k=0;k<6;k++)p[i*N+j]-=a[k*N+i]*a[k*N+j];
  }
  return {rejected:false,nis,x,p:symmetric(p)};
}
function gain(prev,pred){
  // Right solve for P[k] Phi[k+1]' inv(P[k+1|k]).
  const m=mat(prev.p,pred.f,true),l=chol(pred.p,N);
  for(let i=0;i<nn;i+=N){
    for(let j=0;j<N;j++){
      for(let k=0;k<j;k++)m[i+j]-=l[j*N+k]*m[i+k];
      m[i+j]/=l[j*10];
    }
    for(let j=N-1;j>=0;j--){
      for(let k=j+1;k<N;k++)m[i+j]-=l[k*N+j]*m[i+k];
      m[i+j]/=l[j*10];
    }
  }
  return m;
}
function smoothBlock(history,rows){
  let x,p;
  for(let i=history.length-1;i>=0;i--){
    const a=history[i],pred=history[i+1]?.pred;
    if(!pred){x=a.x;p=a.p;}
    else{
      const g=gain(a,pred),d=x.map((v,j)=>v-pred.x[j]);
      x=a.x.map((v,j)=>v+d.reduce((sum,b,k)=>sum+g[j*N+k]*b,0));
      const shift=mat(mat(g,p.map((v,k)=>v-pred.p[k])),g,true);
      p=symmetric(shift.map((v,k)=>v+a.p[k]));
    }
    if(a.index>=0)Object.assign(rows[a.index],{
      smoothX:x[0],smoothY:x[1],smoothZ:x[2],smoothVx:x[3],smoothVy:x[4],smoothVz:x[5],
      smoothSigmaM:sigma(p),smoothVelocitySigmaMps:sigma(p,3)});
  }
}
function closeBlock(s){
  if(s.history.length){smoothBlock(s.history,s.rows);s.history=[];}
}
export function stepNavigation(config,state,input){
  const c=config,s=state,{t,fix,clockSigmaNs=0,dt=1,processorOn=true,clockOn=true,keep=true}=input;
  check(Number.isFinite(t)&&t>=0&&(s.t==null||t>s.t)&&Number.isFinite(dt)&&dt>=0,'Use increasing navigation times and a nonnegative duration.');
  const elapsed=t-(s.t??t);
  const powered=c.enabled&&processorOn&&clockOn;
  const timestamp=Number.isFinite(clockSigmaNs)&&clockSigmaNs>=0;
  if(s.x&&(!powered||t-s.acceptedAt>c.reacquireS)){
    closeBlock(s);
    s.x=null;s.p=null;s.acceptedAt=null;s.resets++;
  }
  if(c.smoothingWindowS&&s.history.length&&t-s.history[0].t>=c.smoothingWindowS)closeBlock(s);
  const obs=powered&&timestamp?measurement(c,fix,t,clockSigmaNs):null;
  const pred=s.x?advance(s.x,s.p,elapsed,c,s.delta):null;
  const q=obs&&pred?correct(pred,obs,c):obs??pred;
  const rejected=!!q?.rejected,accepted=!!obs&&!rejected;
  if(accepted){s.acceptedAt=t;s.fixes++;}
  if(rejected)s.rejections++;
  s.t=t;s.x=q?.x??null;s.p=q?.p??null;
  s.delta=input.plannedDeltaVMps??[0,0,0];
  check(finite3(s.delta),'Use a planned ECEF velocity change in m/s.');
  const age=s.acceptedAt==null?null:t-s.acceptedAt,available=age!=null&&age<=c.maxCoastS;
  const sigmaM=q?sigma(q.p):null,protection=q?c.protectionSigma*sigmaM:null;
  const timing=timestamp&&clockSigmaNs<=c.clockLimitNs;
  const integrity=available&&!input.measurementAlert&&!rejected&&timing&&protection<=c.alertLimitM;
  const status=!c.enabled?'Disabled':!powered?'Unpowered':input.measurementAlert?'GNSS measurement alert':!q?'Waiting for GNSS':rejected?'Innovation rejected':
    !available?'Coast expired':!timing?'Clock alert':!integrity?'Protection alert':!accepted?'Coasting':pred?'Updated':'Initialized';
  const row={tS:t,navAvailable:available,navStatus:status,navAccepted:accepted,navRejected:rejected,
    navAgeS:age,navSigmaM:sigmaM,navVelocitySigmaMps:q?sigma(q.p,3):null,navInnovation:q?.nis??null,
    navProtectionM:protection,navIntegrity:integrity,navMeasurementAlert:!!input.measurementAlert,navAlertLimitM:c.alertLimitM,
    navX:s.x?.[0]??null,navY:s.x?.[1]??null,navZ:s.x?.[2]??null,
    navVx:s.x?.[3]??null,navVy:s.x?.[4]??null,navVz:s.x?.[5]??null,
    navBiasXMps2:s.x?.[6]??null,navBiasYMps2:s.x?.[7]??null,navBiasZMps2:s.x?.[8]??null,
    navBiasSigmaMps2:q?sigma(q.p,6):null};
  if(keep)s.rows.push({...row});
  if(c.smoothing&&q)s.history.push({t,index:keep?s.rows.length-1:-1,x:s.x,p:s.p,pred});
  s.total+=dt;s.valid+=available?dt:0;s.integrity+=integrity?dt:0;
  s.coast=q&&!accepted?s.coast+dt:0;s.maxCoast=Math.max(s.maxCoast,s.coast);
  return row;
}
export function finishNavigation(c,s){
  const rows=s.rows.map(a=>({...a}));
  if(c.smoothing)smoothBlock(s.history,rows);
  const pct=value=>s.total&&c.enabled?100*value/s.total:null;
  return {rows,metrics:{navAvailabilityPct:pct(s.valid),navIntegrityPct:pct(s.integrity),
    navMaxCoastS:s.maxCoast,navRejections:s.rejections,navFixes:s.fixes,navResets:s.resets}};
}

// Only a completed smoothing block is immutable. Drain its published rows
// without breaking indices in the active block or restarting the estimator.
export function drainNavigation(s){
  const n=s.history[0]?.index??s.rows.length;
  if(n<=0)return [];
  for(const row of s.history)if(row.index>=0)row.index-=n;
  return s.rows.splice(0,n);
}

// Scoring is separate from the estimator. Retain the two scalar error series
// for exact percentiles. Reduce them only once, in original sample order.
export function navigationScores(){return {live:[],smooth:[],inside:0,hazards:0};}
export function scoreNavigationBlock(rows,truths,s){
  check(rows.length===truths.length,'Keep one independent state per retained navigation row.');
  return rows.map((r,i)=>{
    const truth=truths[i];
    check(truth?.t==null||truth.t===r.tS,'Navigation score times must match.');
    const valid=r.navAvailable&&finite3(truth?.position)&&finite3(truth?.velocity);
    const error=(v,a,b,c)=>Math.hypot(a-v[0],b-v[1],c-v[2]);
    const navErrorM=valid?error(truth.position,r.navX,r.navY,r.navZ):null;
    const navVelocityErrorMps=valid?error(truth.velocity,r.navVx,r.navVy,r.navVz):null;
    const smoothErrorM=valid&&r.smoothX!=null?error(truth.position,r.smoothX,r.smoothY,r.smoothZ):null;
    const smoothVelocityErrorMps=valid&&r.smoothVx!=null?error(truth.velocity,r.smoothVx,r.smoothVy,r.smoothVz):null;
    const navHazard=valid?r.navIntegrity&&navErrorM>r.navAlertLimitM:null;
    if(valid){s.live.push(navErrorM);s.inside+=+(navErrorM<=r.navProtectionM);s.hazards+=+navHazard;}
    if(smoothErrorM!=null)s.smooth.push(smoothErrorM);
    return {...r,navErrorM,navVelocityErrorMps,smoothErrorM,smoothVelocityErrorMps,navHazard};
  });
}
export function navigationScoreMetrics({live,smooth,inside,hazards}){
  const p95=a=>a.length?a.slice().sort((a,b)=>a-b)[Math.ceil(.95*a.length)-1]:null;
  const rms=a=>a.length?Math.sqrt(a.reduce((s,x)=>s+x*x,0)/a.length):null;
  return {navP95M:p95(live),smoothP95M:p95(smooth),navRmsM:rms(live),smoothRmsM:rms(smooth),
    navContainmentPct:live.length?100*inside/live.length:null,navHazards:live.length?hazards:null,navScored:live.length};
}
export function scoreNavigation(rows,truths){
  const scores=navigationScores();
  return {rows:scoreNavigationBlock(rows,truths,scores),metrics:navigationScoreMetrics(scores)};
}
