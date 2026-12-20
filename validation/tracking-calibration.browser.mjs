// Independent draws use the fixed Orekit truth geometry. Generate the trial
// requests in Chromium. All filter solves run in the production Web Worker.
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {runSession} from '../tests/estimation-session.mjs';
import {plan,fixture} from '../tests/tracking-case.mjs';

await runSession({...plan(),name:'Tracking calibration'},async({page,folder})=>{
  const record=await page.evaluate(async({reference,template})=>{
    const library=await import('/assets/satellite.mjs');
    const {createVehicle}=await import('/vehicles.mjs');
    const worker=new Worker('/estimation-worker.mjs',{type:'module'});
    const {initial,expected,stations,product,cutoff,final}=reference;
    const points=Object.entries(stations).map(([id,[latitude,longitude,h]])=>({id,label:id,latitude,longitude,heightKm:h/1000}));
    function solve(request){
      return new Promise((resolve,reject)=>{
        worker.onerror=e=>reject(Error(e.message));
        worker.onmessage=({data})=>{
          if(data.error)reject(Error(data.error));
          else if(data.result)resolve(data.result);
        };
        worker.postMessage({action:'tracking',request});
      });
    }
    // Forward solve with the lower Cholesky factor. Fails on any nonpositive pivot.
    function nees(error,P){
      const L=[],y=[];
      for(let i=0;i<6;i++){
        L[i]=[];
        for(let j=0;j<=i;j++){
          let q=P[i][j];
          for(let k=0;k<j;k++)q-=L[i][k]*L[j][k];
          if(i===j&&!(q>0))throw Error('Nonpositive posterior covariance');
          L[i][j]=i===j?Math.sqrt(q):q/L[j][j];
        }
        y[i]=(error[i]-y.reduce((s,x,j)=>s+x*L[i][j],0))/L[i][i];
      }
      return y.reduce((sum,x)=>sum+x*x,0);
    }
    const rows=[];
    const begin=performance.now();
    try{
      for(let i=1;i<=64;i++){
        const seed=18251091+67103*i;
        let x=seed;
        const uniform=()=>{
          x^=x<<13;x^=x>>>17;x^=x<<5;return ((x>>>0)+.5)/4294967296;
        };
        const gaussian=()=>Math.sqrt(-2*Math.log(uniform()))*Math.cos(2*Math.PI*uniform());
        const state=initial.map((x,j)=>(x+gaussian()*(j<3?150:.05))/1000);
        const definition={...template.definition,positionKm:state.slice(0,3),velocityKmS:state.slice(3)};
        const trial=createVehicle({...template,id:'3000000460',definition},library);
        const bias=Object.fromEntries(points.map(site=>['point:'+site.id,16*gaussian()]));
        const measurements=product.measurements.map((m,j)=>({...m,
          value:expected[j].truth+(m.kind==='range'?bias[m.station]:0)+m.bias+m.sigma*gaussian()}));
        const file=new File([JSON.stringify({measurements,eop:product.eop})],'measurements.json');
        const start=performance.now();
        const result=await solve({file,trial,stations:points,cutoff,options:{noise:0,step:10}});
        const elapsed=performance.now()-start;
        const error=result.final.state.map((x,j)=>x-final[j]);
        rows.push({seed,elapsed,positionM:Math.hypot(...error.slice(0,3)),velocityMps:Math.hypot(...error.slice(3)),
          nees:nees(error,result.final.covariance),prediction:result.prediction,rejected:result.rejected,
          positionComponentsInside:error.slice(0,3).filter((x,j)=>Math.abs(x)<=1.96*result.final.sigma[j]).length});
      }
      const average=f=>rows.reduce((s,r)=>s+f(r),0)/rows.length;
      const q=(f,p)=>rows.map(f).sort((a,b)=>a-b)[Math.ceil(rows.length*p)-1];
      return {reference:reference.version,sourceHash:reference.generator,elapsed:performance.now()-begin,
        summary:{trials:rows.length,meanNEES:average(r=>r.nees),componentContainment:average(r=>r.positionComponentsInside)/3,
          measurementContainment:average(r=>r.prediction.contained),rmsZ:Math.sqrt(average(r=>r.prediction.rmsZ**2)),
          positionP50M:q(r=>r.positionM,.5),positionP95M:q(r=>r.positionM,.95),velocityP95Mps:q(r=>r.velocityMps,.95),
          elapsedP50Ms:q(r=>r.elapsed,.5),elapsedP95Ms:q(r=>r.elapsed,.95)},rows};
    }finally{worker.terminate()}
  },{reference:fixture,template:plan().commands[0].spec});
  await writeFile(join(folder,'calibration.json'),JSON.stringify(record,null,2));
  console.log(record.summary);
  const {meanNEES,measurementContainment,rmsZ}=record.summary;
  assert.ok(meanNEES>3&&meanNEES<10);
  assert.ok(measurementContainment>.92&&measurementContainment<.98);
  assert.ok(rmsZ>.9&&rmsZ<1.1);
});
