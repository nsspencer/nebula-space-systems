import {labWorker,getCompute} from './compute-settings.mjs';
import {newId} from './scenario-contract.mjs';
import {choices} from './design.mjs';

export function openConstellation(ctx){
  const {el,btn,input,select,graph,project}=ctx;
  const w=ctx.windowFor('constellation','Insert constellation');
  const body=w.body,id='shell-'+newId();
  const summary=el(body,'strong');
  const form=el(body,'form');
  const pair=()=>el(form,'div','','qe-pair');
  const name=input(form,'Group and spacecraft prefix','name','Shell '+(graph.lab.groups.length+1),'text',{maxLength:60});
  const nums={};
  function num(host,key,label,value,min,max,step='any'){
    const n=nums[key]=input(host,label,key,value,'number');
    if(min!=null)n.min=min;if(max!=null)n.max=max;
    n.step=step;
  }
  const epoch=input(form,'Element epoch · UTC','epoch',new Date(project.epoch??project.start).toISOString().slice(0,-1),'datetime-local');
  epoch.step='.001';
  const row=pair();
  num(row,'planes','Planes',3,1,null,1);
  num(row,'perPlane','Spacecraft per plane',4,1,null,1);
  const shape=pair();
  num(shape,'altitudeKm','Altitude · km',550,0);
  num(shape,'inclination','Inclination · °',53,0,180);
  const orientation=pair();
  num(orientation,'raan','First RAAN · °',0);
  num(orientation,'anomaly','First mean anomaly · °',0);
  const offsets=pair();
  num(offsets,'span','RAAN span · °',360,0,360);
  num(offsets,'phase','Shift per plane · °',10);
  const note=el(form,'p','','sd-source');
  const dyn=pair();
  const prop=select(dyn,'Propagation','propagator',{'two-body':'Two body',j2:'J2',j3:'J2 + J3',advanced:'Advanced'},'j2');
  const attitude=select(dyn,'Display attitude','attitude',{auto:'Automatic',lvlh:'Earth pointing',solar:'Sun pointing',inertial:'Inertial hold'},'lvlh');
  const style=pair();
  const model=select(style,'3D model','model',choices,'cubesat-6u-wings');
  const color=input(style,'Color','color','#54d9ff','color');
  el(form,'p','Creates individual circular TEME orbits in one reusable group. Edit each member independently after insertion. Coverage can count members separately or as one asset.','sd-source');
  const details=el(form,'details');
  el(details,'summary','Object command');
  const command=el(details,'textarea');command.readOnly=true;command.rows=8;command.style.width='100%';
  const progress=el(body,'progress');progress.max=1;progress.style.width='100%';
  const bar=el(body,'div','','sd-actions');
  let worker,request;
  const go=btn(bar,'Insert group',run,'primary');
  const cancel=btn(bar,'Stop',()=>{stop();w.notice.textContent='Stopped. No objects added.';});
  function update(){
    const spec=Object.fromEntries(Object.entries(nums).map(([k,n])=>[k,n.valueAsNumber]));
    Object.assign(spec,{name:name.value.trim(),propagator:prop.value,attitude:attitude.value,model:model.value,color:color.value,epoch:Date.parse(epoch.value+'Z')});
    const {planes,perPlane,span,phase}=spec,count=planes*perPlane;
    const valid=form.checkValidity()&&Number.isSafeInteger(count)&&span>0&&spec.altitudeKm>0&&spec.name&&Number.isSafeInteger(spec.epoch);
    go.disabled=!valid||!!worker;
    summary.textContent=valid?count.toLocaleString()+' spacecraft · '+planes+' planes':'Check the orbit and plane settings';
    note.textContent=valid?'Adjacent planes differ by '+Number((span/planes).toPrecision(6))+'° in RAAN and '+phase+'° in mean anomaly. Slots are '+Number((360/perPlane).toPrecision(6))+'° apart. Use a 360° span for a full circle or 180° for a half circle.':'Use positive counts, altitude and span.';
    w.notice.textContent=valid?'Estimated raw orbit records · '+(count*(prop.value==='advanced'?3:.5)/1024).toFixed(2)+' MiB. Editing, propagation and graphics use additional memory.':'';
    request={version:1,commands:[{action:'insert',kind:'constellation',id,spec}]};
    command.value=valid?JSON.stringify(request,null,2):'';
  }
  function stop(){
    worker?.terminate();worker=null;
    for(const e of form.elements)e.disabled=false;
    cancel.hidden=progress.hidden=true;update();
  }
  async function run(){
    if(worker||!form.reportValidity())return;
    if(ctx.graph!==graph)throw Error('The scenario changed. Open Insert constellation again.');
    const source=ctx.snapshot();
    const job=worker=labWorker();
    for(const e of form.elements)e.disabled=true;
    progress.value=0;progress.hidden=cancel.hidden=false;go.disabled=true;
    job.onerror=e=>{stop();w.notice.textContent=e.message||'The worker stopped. No objects added.';};
    job.onmessage=async({data})=>{
      if(worker!==job)return;
      if(data.progress!=null){progress.value=data.progress;w.notice.textContent='Building spacecraft · '+Math.floor(data.progress*100)+'%';return;}
      job.terminate();
      try{
        if(data.error)throw Error(data.error);
        if(ctx.graph!==graph)throw Error('The scenario changed. Open Insert constellation again.');
        const next=data.result.project;
        next.workspace.desk=ctx.snapshot().workspace.desk;
        cancel.hidden=true;
        await ctx.change(next,id,'Insert constellation');
        w.close();ctx.pick(id);
      }catch(e){stop();w.notice.textContent=e.message;}
    };
    job.postMessage({serial:1,project:{...source,workspace:{...source.workspace,desk:undefined}},
      request:{mode:'actions',document:request,progress:true},compute:getCompute()});
  }
  w.dispose=()=>worker?.terminate();
  form.oninput=update;form.onsubmit=e=>{e.preventDefault();if(!go.disabled)go.click();};
  stop();
}
