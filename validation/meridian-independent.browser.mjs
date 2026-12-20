// Recompute full-resolution telemetry in the browser from the GUI export.
// Node launches the harness, transfers files, and stores the browser's report.
import {chromium} from 'playwright-core';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {start} from '../server.mjs';

const root=join('output','Meridian-Year',process.argv[2]??'short');
const load=key=>readFile(join(root,key+'.json'),'utf8');
const [scenario,flight,products,transfers]=await Promise.all(['scenario','flight','products','transfers'].map(load));
const edge=process.argv[3]==='edge';
const reference=edge?await load('independent'):null;
const executablePath=(edge?[process.env.EDGE_PATH,join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles??'','Microsoft/Edge/Application/msedge.exe'),'/usr/bin/microsoft-edge']:
  [process.env.CHROME_PATH,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),'/usr/bin/chromium']).find(x=>x&&existsSync(x));
if(!executablePath)throw Error('The requested browser was not found.');
const app=await start({port:0,offline:true,host:'127.0.0.1'});
let browser;
try{
  browser=await chromium.launch({executablePath});
  const page=await browser.newPage();
  await page.route('**/*',route=>route.request().url().startsWith(app.url+'/')&&route.request().method()==='GET'?route.continue():route.abort());
  await page.route(app.url+'/check',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Meridian independent checks</title>'}));
  await page.goto(app.url+'/check');
  await page.evaluate(async()=>{
    window.libs=await Promise.all(['/scenarios.mjs','/assets/satellite.mjs','/engineering-mission.mjs','/forces.mjs','/force-data.mjs','/iau.mjs'].map(url=>import(url)));
  });
  await page.context().setOffline(true);
  const report=await page.evaluate(({scenario,flight,products,transfers})=>{
    const [{importScenario},sat,{runMission},{bodyVectors},{de440Position},{terrestrialDays}]=window.libs;
    const project=importScenario(scenario),c=project.workspace.engineering,o=c.operations;
    const packet=JSON.parse(flight),source=packet.flight,metrics=source.metrics;
    const guiProducts=JSON.parse(products),guiTransfers=JSON.parse(transfers);
    // Preserve every integration interval. Retention is the only input change.
    o.timing.keepEvery=1;
    const result=runMission(project,c,sat,{compact:true}),rows=result.samples;
    const day=86400,rad=Math.PI/180,deg=1/rad,epoch=source.inputs.context.epoch;
    const checks=[],fails=[];
    function check(name,value,target=0,tolerance=0){
      const delta=Math.abs(value-target);
      const pass=Number.isFinite(value)&&Number.isFinite(target)&&delta<=tolerance;
      checks.push({name,value,target,tolerance,delta,pass});
      if(!pass)fails.push(name);
    }
    for(const k of ['requested','captured','delivered','steps','stationOutages'])
      check('Replayed '+k,result.metrics[k],metrics[k]);
    for(const k of ['energyUsedWh','energyGeneratedWh','minBatteryPct','onTimePct','accessS','availableS','groundCostUsd',
      'eclipseEquivalentS','discardedMB','sentMB','peakStorageMB','offsetM','deltaVMps'])
      check('Replayed '+k,result.metrics[k],metrics[k],1e-7);
    check('All intervals retained',rows.length,metrics.steps);
    check('GUI products exported',guiProducts.length,result.products.length);
    check('GUI transfers exported',guiTransfers.length,result.transfers.length);
    const clocks=new Map(rows.map(q=>[Math.round(q.tS*1000),q]));
    const bySite=source.operationsReport.rows.map(row=>{
      const x=o.stations.find(s=>s.id===row.station);
      const station={latitude:x.latDeg*rad,longitude:x.lonDeg*rad,height:x.heightKm};
      const nodes=x.horizon.split(',').filter(Boolean).map(e=>e.split(':').map(Number)).sort((a,b)=>a[0]-b[0]);
      if(nodes.length)nodes.push([360+nodes[0][0],nodes[0][1]]);
      function mask(az){
        if(!nodes.length)return x.maskDeg;
        if(az<nodes[0][0])az+=360;
        const i=nodes.findIndex((p,k)=>k>0&&p[0]>=az);
        const [a,b]=nodes[i-1],[d,e]=nodes[i];
        return Math.max(x.maskDeg,b+(e-b)*(az-a)/(d-a));
      }
      return {id:x.id,station,mask,maskDeg:x.maskDeg,expectedS:row.visibleS,visibleS:0,refinedS:0,windows:0,
        first:undefined,upper:undefined,prevElevation:null,previousT:0,outages:source.operationsReport.windows.filter(w=>w.station===x.id)};
    });
    const ecf=q=>({x:q.ecefXM/1000,y:q.ecefYM/1000,z:q.ecefZM/1000});
    const look=(site,q)=>sat.ecfToLookAngles(site.station,ecf(q));
    let accessS=0,availableS=0,visibleRows=0,illegal=0,maxElevationDeg=0,maxDelayS=0,mountBlocked=0;
    const timing={};
    for(const q of rows){
      let visible=0;
      for(const site of bySite){
        const {azimuth,elevation,rangeSat}=look(site,q),e=elevation*deg,h=e-site.maskDeg;
        const up=h>=0;
        if(up){visible++;site.visibleS+=q.dtS;}
        if(site.prevElevation==null){
          if(up){site.first=q.tS;site.windows++;}
        }else{
          const was=site.prevElevation>=0;
          if(was!==up){
            const cross=site.previousT+(q.tS-site.previousT)*site.prevElevation/(site.prevElevation-h);
            if(up){site.first=cross;site.windows++;}
            else{site.refinedS+=cross-site.first;site.first=undefined;}
          }
        }
        site.prevElevation=h;site.previousT=q.tS;
        if(q.station===site.id){
          visibleRows++;availableS+=q.dtS;
          if(!up||site.outages.some(w=>q.tS>=w.startS&&q.tS<w.endS))illegal++;
          if(e+1e-6<site.mask(azimuth*deg))mountBlocked++;
          maxElevationDeg=Math.max(maxElevationDeg,Math.abs(e-q.elevationDeg));
          maxDelayS=Math.max(maxDelayS,Math.abs(rangeSat/299792.458-q.propagationDelayS));
          timing[Math.round(q.tS*1000)]=rangeSat/299792.458;
        }
      }
      if(visible)accessS+=q.dtS;
    }
    for(const site of bySite)if(site.first!=null)site.refinedS+=metrics.durationS-site.first;
    check('Selected terminal while in outage or below mask',illegal);
    check('Selected terminal below azimuth-dependent mask',mountBlocked);
    check('Geometric access union (s)',accessS,metrics.accessS,1e-6);
    check('Selected terminal duration (s)',availableS,metrics.availableS,1e-6);
    check('Access partition (s)',metrics.availableS+metrics.weatherBlockedS+metrics.outageBlockedS+metrics.competitionBlockedS+metrics.terminalBlockedS,metrics.accessS,1e-6);
    check('Maximum station duration residual (s)',Math.max(...bySite.map(x=>Math.abs(x.visibleS-x.expectedS))),0,1e-6);
    check('Maximum selected elevation residual (deg)',maxElevationDeg,0,1e-6);
    check('Maximum propagation delay residual (s)',maxDelayS,0,1e-10);
    // Solar rays are intersected directly with the WGS84 ellipsoid. The
    // reference never uses the app's limb angles, circle lens or offsets.
    const a=6378.137,b=a*(1-1/298.257223563),solarRadiusKm=695700;
    const ray=(x,y,z,sx,sy,sz)=>{
      const h=(x*sx+y*sy)/(a*a)+z*sz/(b*b);
      if(h>=0)return false;
      return h*h>=((x*x+y*y)/(a*a)+z*z/(b*b)-1)*((sx*sx+sy*sy)/(a*a)+sz*sz/(b*b));
    };
    function shadow(x,y,z,time,n){
      if(!de440Position(terrestrialDays(time)))throw Error('No DE440 coverage for '+new Date(time).toISOString());
      const v=bodyVectors(time);
      const sx=v[0]-x,sy=v[1]-y,sz=v[2]-z,L=Math.hypot(sx,sy,sz),ux=sx/L,uy=sy/L,uz=sz/L;
      const along=x*ux+y*uy+z*uz,r=Math.hypot(x,y,z),near=Math.sqrt(Math.max(0,r*r-along*along));
      const cone=solarRadiusKm/Math.sqrt(L*L-solarRadiusKm*solarRadiusKm);
      if(along>r*cone||near>a+2*r*cone)return 0;
      if(along<0&&near<b-2*r*cone)return 1;
      const h=Math.hypot(ux,uy),ex=uy/h,ey=-ux/h;
      const fx=-uz*ey,fy=uz*ex,fz=ux*ey-uy*ex;
      let count=0,dark=0;
      for(let i=0;i<n;i++){
        const p=(i+.5)*2/n-1,u=p*cone;
        const lo=Math.ceil(n*(1-Math.sqrt(1-p*p))/2-.5);
        for(let j=lo;j<n-lo;j++){
          const w=((j+.5)*2/n-1)*cone;
          if(ray(x,y,z,ux+u*ex+w*fx,uy+u*ey+w*fy,uz+w*fz))dark++;
          count++;
        }
      }
      return dark/count;
    }
    function midpoint(q,next,t){
      const h=q.dtS,dt=t*h;
      const position=(x,v)=>q[x]+dt*q[v]+t*t*((3-2*t)*(next[x]-q[x])+h*((t-2)*q[v]+(t-1)*next[v]));
      return [position('xKm','vxKms'),position('yKm','vyKms'),position('zKm','vzKms'),q.time+dt*1000];
    }
    let sampledS=0,refinedS=0,peakFraction=0,partial=0,entries=0,prior=0;
    const eclipseRows=[];
    const [,xKm,yKm,zKm,vxKms,vyKms,vzKms]=result.finalState;
    for(let i=0;i<rows.length;i++){
      const q=rows[i],next=rows[i+1]??{xKm,yKm,zKm,vxKms,vyKms,vzKms};
      const f=shadow(q.xKm,q.yKm,q.zKm,q.time,600);
      const original=1-q.sunlightPct/100;
      sampledS+=f*q.dtS;
      if(f>=.5&&prior<.5)entries++;
      prior=f;
      peakFraction=Math.max(peakFraction,Math.abs(f-original));
      if((f>0&&f<1)||(original>0&&original<1)){
        partial++;eclipseRows.push({time:q.time,tS:q.tS,stepS:q.dtS,blocked:f,model:original});
      }
      if(f>0&&f<1||q.sunlightPct!==next.sunlightPct){
        const n=Math.ceil(q.dtS/.125);
        for(let j=0;j<n;j++)refinedS+=q.dtS/n*shadow(...midpoint(q,next,(j+.5)/n),120);
      }else refinedS+=f*q.dtS;
    }
    check('Solar disk maximum fractional residual',peakFraction,0,.005);
    check('Sampled eclipse duration (s)',sampledS,metrics.eclipseEquivalentS,1.5);
    // Independently sum each installed device's bus-side draw and track
    // charge by terminal power + I²R loss and coulombic efficiency.
    const v=c.vehicle,cell=v.battery;
    const efficiency=new Map(v.rails.map(r=>[r.id,r.efficiencyPct/100]));
    const branches=result.installation.map(part=>['deviceW_'+part.id,efficiency.get(part.rail)]);
    const startingWh=cell.capacityWh*cell.initialPct/100*cell.initialHealthPct/100;
    let storedWh=startingWh,netWh=0,solarWh=0,loadWh=0,wasteWh=0,lossWh=0,clipWh=0;
    let peakBusW=0,peakCellWh=0,peakCellW=0,elapsed=0,impulse=0,totalFuel=0;
    for(const row of rows){
      const h=row.dtS/3600;
      let demand=0;
      for(const [key,eff] of branches)demand+=(row[key]??0)/eff;
      const terminalW=row.busV*row.batteryA;
      const chemicalW=terminalW+row.cellResistanceOhm*row.batteryA**2;
      const draw=chemicalW*(row.batteryA>0?100/cell.dischargeEfficiencyPct:cell.chargeEfficiencyPct/100);
      const capWh=cell.capacityWh*row.healthPct/100;
      const nextWh=storedWh-draw*h;
      clipWh+=Math.max(0,nextWh-capWh);
      storedWh=Math.max(0,Math.min(capWh,nextWh));
      lossWh+=(draw-terminalW)*h;
      peakCellWh=Math.max(peakCellWh,Math.abs(storedWh-row.energyWh));
      peakCellW=Math.max(peakCellW,Math.abs(terminalW+demand*-1+row.solarW-row.curtailedW));
      peakBusW=Math.max(peakBusW,Math.abs(demand-row.powerW));
      solarWh+=row.solarW*h;loadWh+=demand*h;wasteWh+=row.curtailedW*h;
      netWh+=(row.solarW-demand-row.curtailedW)*h;
      elapsed+=row.dtS;impulse+=row.thrustN*row.dtS;
      totalFuel+=row.thrustN*row.dtS/(v.propulsion.ispS*9.80665);
    }
    check('Elapsed interval sum (s)',elapsed,metrics.durationS,1e-6);
    check('Generated energy (Wh)',solarWh,metrics.energyGeneratedWh,1e-7);
    check('Device energy plus conversion losses (Wh)',loadWh,metrics.energyUsedWh,1e-7);
    check('Device power residual (W)',peakBusW,0,1e-7);
    check('Terminal current power residual (W)',peakCellW,0,1e-7);
    check('Maximum cell state residual (Wh)',peakCellWh,0,1e-7);
    check('Integrated conservation residual (Wh)',netWh+startingWh-rows.at(-1).energyWh-lossWh-clipWh,0,1e-7);
    check('Impulse from thrust (N s)',impulse,metrics.impulseNs,1e-7);
    check('Propellant consumed (kg)',totalFuel,metrics.initialMassKg-metrics.finalMassKg,1e-9);
    // Reconcile individual recorder events and receipt times using exported
    // GUI transactions, without using the mission's recorderResidual channel.
    const r=o.requests,compressed=r.rawMB/r.compression;
    let badRequests=0,badLegs=0,arrivalError=0,deadlines=0,credited=0,lastError=0;
    let raw=0,saved=0,sent=0,discard=0,storage=0,sampleError=0,peakMB=0;
    const writes=new Map(),removals=new Map(),sentById=new Map(),lastById=new Map(),throughput=new Map();
    function add(map,key,mb){map.set(key,(map.get(key)??0)+mb);}
    const ms=s=>Math.round(1000*s);
    for(const x of guiTransfers){
      const t=ms(x.tS),q=clocks.get(t);
      if(!q||q.station!==x.station||!q.downlinkOn||x.mb<0||!q.recorderOn||ms(q.tS+q.dtS)!==ms(x.endS))badLegs++;
      const arrival=x.endS+timing[t];
      arrivalError=Math.max(arrivalError,Math.abs(arrival-x.arrivalS));
      lastById.set(x.id,Math.max(lastById.get(x.id)??0,arrival));add(sentById,x.id,x.mb);
      add(throughput,t,x.mb);add(writes,ms(x.endS),-x.mb);sent+=x.mb;
    }
    for(const [t,n] of throughput){
      const q=clocks.get(t);
      if(n>q.downlinkRateMBps*q.dtS+1e-7)badLegs++;
    }
    for(const [i,p] of guiProducts.entries()){
      const key=result.products[i],sum=sentById.get(p.id)??0;
      if(!key||key.id!==p.id||key.source!==p.source||key.status!==p.status||
        Math.abs(sum-p.sentMB)>1e-7||p.deadlineS!==p.requestedS+r.deadlineS)badRequests++;
      if(p.captureS!=null){
        add(writes,ms(p.captureS),r.rawMB);raw+=r.rawMB;
        if(p.processedS!=null){add(writes,ms(p.processedS),compressed-r.rawMB);saved+=r.rawMB-compressed;}
        if(p.status==='expired'){
          const bytes=(p.processedS==null?r.rawMB:compressed)-sum;
          discard+=bytes;add(removals,ms(p.deadlineS),bytes);
        }
      }
      const receipt=Math.abs(sum-compressed)<1e-7?lastById.get(p.id)+o.network.groundProcessingS:null;
      if(receipt!=null&&receipt<=p.deadlineS&&receipt<=metrics.durationS)credited++;
      if((p.receiptS==null)!==(receipt==null))deadlines++;
      if(receipt!=null)lastError=Math.max(lastError,Math.abs(receipt-p.receiptS));
    }
    for(const q of rows){
      storage-=removals.get(ms(q.tS))??0;
      storage+=writes.get(ms(q.tS+q.dtS))??0;
      sampleError=Math.max(sampleError,Math.abs(storage-q.storageMB));
      peakMB=Math.max(peakMB,storage);
    }
    storage-=removals.get(ms(metrics.durationS))??0;
    check('Inconsistent requests',badRequests);check('Invalid transfers',badLegs);
    check('Missing or spurious receipts',deadlines);
    check('Packet arrival residual (s)',arrivalError,0,1e-7);
    check('Product receipt residual (s)',lastError,0,1e-7);
    check('On-time products',credited,metrics.delivered);
    check('On-time percentage',100*credited/guiProducts.length,metrics.onTimePct,1e-7);
    check('Raw input (MB)',raw,metrics.rawMB,1e-6);
    check('Compression savings (MB)',saved,metrics.compressedAwayMB,1e-6);
    check('Transmitted (MB)',sent,metrics.sentMB,1e-6);
    check('Discarded (MB)',discard,metrics.discardedMB,1e-6);
    check('Interval recorder residual (MB)',sampleError,0,1e-6);
    check('Peak occupancy (MB)',peakMB,metrics.peakStorageMB,1e-6);
    check('Final occupancy (MB)',storage,metrics.remainingMB,1e-6);
    check('Recorder total residual (MB)',raw-saved-sent-discard-storage,0,1e-6);
    return {date:new Date(epoch).toISOString(),manifest:source.review.manifest,
      scope:'One export replay in an offline browser. Independent reference computations use the same state samples and GUI transactions.',
      durationS:metrics.durationS,steps:rows.length,checks,fails,
      geometry:{visibleRows,accessS,availableS,maxElevationDeg,maxDelayS,
        sites:bySite.map(({id,windows,visibleS,refinedS,expectedS})=>({id,windows,visibleS,expectedS,refinedS}))},
      eclipse:{entries,partial,peakFraction,productionS:metrics.eclipseEquivalentS,sampledS,refinedS,samplingDifferenceS:metrics.eclipseEquivalentS-refinedS,rows:eclipseRows},
      energy:{startingWh,storedWh,solarWh,loadWh,wasteWh,lossWh,clipWh,peakBusW,peakCellWh,peakCellW},
      data:{requested:guiProducts.length,credited,transfers:guiTransfers.length,raw,saved,sent,discard,storage,peakMB,sampleError}};
  },{scenario,flight,products,transfers});
  report.browser={application:edge?'Edge':'Chrome',version:browser.version()};
  await writeFile(join(root,edge?'independent-edge.json':'independent.json'),JSON.stringify(report,null,2)+'\n');
  if(edge){
    const comparison=await page.evaluate(({report,reference})=>{
      const a=JSON.parse(reference),b=report;
      if(a.manifest.metricSha256!==b.manifest.metricSha256||a.manifest.inputSha256!==b.manifest.inputSha256)throw Error('Flight manifests differ.');
      const deltas=a.checks.map(x=>{
        const y=b.checks.find(test=>test.name===x.name);
        if(!y||x.tolerance!==y.tolerance||x.target!==y.target)throw Error('Test definitions differ for '+x.name);
        const delta=Math.abs(x.value-y.value);
        return {name:x.name,chrome:x.value,edge:y.value,tolerance:x.tolerance,delta,pass:x.pass&&y.pass&&delta<=x.tolerance};
      });
      if(deltas.length!==b.checks.length)throw Error('Test counts differ.');
      return {inputSha256:a.manifest.inputSha256,metricSha256:a.manifest.metricSha256,
        chrome:a.browser??{application:'Chrome'},edge:b.browser,checks:deltas.length,
        exact:deltas.filter(v=>v.delta===0).length,failed:deltas.filter(v=>!v.pass).map(v=>v.name),deltas};
    },{report,reference});
    await writeFile(join(root,'browser-comparison.json'),JSON.stringify(comparison,null,2)+'\n');
    console.log(JSON.stringify({...comparison,deltas:undefined}));
    if(comparison.failed.length)process.exitCode=1;
  }
  console.log(JSON.stringify({checked:report.checks.length,failed:report.checks.filter(x=>!x.pass),geometry:{...report.geometry,sites:undefined},
    eclipse:{...report.eclipse,rows:undefined},energy:report.energy,data:report.data}));
  if(report.fails.length)process.exitCode=1;
}finally{await browser?.close();await app.close();}
