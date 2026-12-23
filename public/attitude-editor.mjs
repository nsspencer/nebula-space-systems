import {parseAttitude} from './attitude-history.mjs';
import {attitudeAem} from './orbit-exchange.mjs';
import {frameProvenance,frameSummary} from './frame-metadata.mjs';

// Owned by the device editor. A second camera can reuse the first camera's
// spacecraft history without repeating the command or its integration.
export function attitudeEditor(ctx,parent,prior,owner,kind){
  const {el,select,input,graph}=ctx;
  const host=el(parent,'details');host.id='sd-attitude';
  el(host,'summary','Spacecraft slews, settling and attitude file');
  const state=prior.attitude??{};
  const choices={off:'Use pointing law directly',law:'Slew to pointing law',file:'Slew to quaternion commands',playback:'Play measured quaternions'};
  const mode=select(host,'Body attitude','bodyMode',choices,state.mode??'off');
  const sharing=el(host,'p','','sd-source');
  const controls=el(host,'div');
  const initial=select(controls,'Initial attitude','attitudeInitial',{nadir:'LVLH · nadir',command:'Start on command'},state.initial??'nadir');
  const dynamics=el(controls,'div','','sd-pair');
  const fields={};
  const entry=(host,name,label,value)=>fields[name]=input(host,label,'body-'+name,state[name]??value,'number');
  entry(dynamics,'rateDegS','Maximum rate · °/s',1);
  entry(dynamics,'acceleration','Acceleration · °/s²',.2);
  entry(dynamics,'toleranceDeg','Lock tolerance · °',.2);
  const timing=el(controls,'div','','sd-pair');
  entry(timing,'settleSeconds','Settling time · s',5);
  entry(timing,'stepSeconds','Integration step · s',2);
  entry(timing,'sunKeepoutDeg','Sun exclusion · °',0);
  entry(timing,'earthKeepoutDeg','Nadir exclusion · °',0);
  el(controls,'p','Keep-out angles apply to the final camera axis. A commanded body must stay within tolerance continuously before imaging. A measured arc starts its settling timer at the first available sample.');
  const table=el(controls,'div');
  const upload=el(table,'input');upload.type='file';upload.accept='.csv,.txt,.aem,.kvn';upload.setAttribute('aria-label','Attitude CSV or AEM file');
  const label=el(table,'label','Attitude CSV · body to TEME','field');
  const csv=el(label,'textarea');csv.name='attitudeCsv';csv.rows=5;csv.value=state.csv??'';
  csv.placeholder='seconds,qx,qy,qz,qw,hinge_deg\n0,0,0,0,1,0\n60,0,0.382683,0,0.923880,15';
  const summary=el(table,'p','','sd-source');
  el(table,'p','Upload a single-arc AEM or CSV. Use elapsed seconds from scenario start or UTC with Z. Enter unit quaternions scalar last. The optional hinge_deg column rotates the camera about local +Y after the mount. Samples interpolate along the shortest arc without extrapolation.');
  const output=el(table,'div','','sd-actions');
  const designator=input(output,'Object ID','attitudeObjectId','','text');
  const save=el(output,'button','Export AEM');
  save.type='button';
  save.title='Export the authored body quaternions. Slew response and separate hinge motion are excluded.';
  let bus,origin;
  save.onclick=()=>{
    try{
      const record=graph.objects.get(owner.value)?.record;
      const text=attitudeAem(csv.value,{name:record[1],objectId:designator.value.trim(),epoch:ctx.project.start,
        source:mode.value==='file'?'Authored commands before slew and settling':'Playback body samples',
        comments:origin?['Imported '+frameSummary(origin)]:[]});
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
      link.download=record[0]+'-'+text.match(/COMMENT Nebula Space Systems revision (\w+)/)[1]+'.aem';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
    }catch(e){summary.textContent=e.message;}
  };
  function preview(){
    try{
      const {rows}=parseAttitude(csv.value);
      summary.textContent=rows.length+' samples · '+((rows.at(-1).t-rows[0].t)/1000).toFixed(1)+' s';
      if(origin)summary.textContent+=' · Imported '+frameSummary(origin);
      if(rows.some(r=>r.hinge))summary.textContent+=' · AEM cannot include separate hinge angles. Use a body-only series for AEM.';
    }catch(e){summary.textContent=e.message;}
  }
  upload.onchange=async()=>{
    const file=upload.files?.[0];
    if(!file)return;
    try{
      if(file.size>8*1048576&&!confirm('Reading '+(file.size/1048576).toFixed(1)+' MiB of attitude data can use several times that much memory. Continue?'))return;
      const text=await file.text();
      if(/CCSDS_AEM_VERS/.test(text)){
        const {aemAttitudeCsv,selectedArc}=await import('./orbit-exchange.mjs');
        const satellite=await import('/assets/satellite.mjs');
        const forces=graph.objects.get(owner.value)?.record?.[16]?.forces;
        const converted=aemAttitudeCsv(text,satellite,forces);
        origin=frameProvenance(selectedArc(text),forces);
        csv.value=converted;
      }else{csv.value=text;origin=null;}
      preview();
    }catch(e){summary.textContent=e.message;}
  };
  csv.oninput=()=>{origin=null;preview();};
  function update(){
    host.hidden=kind.value!=='sensor'||!graph.objects.get(owner.value)?.record;
    if(bus!==owner.value){
      const was=bus?mode.value:state.source??state.mode;
      bus=owner.value;
      designator.value=graph.objects.get(bus)?.record?.[0]??'';
      while(mode.options.length>4)mode.remove(4);
      for(const n of graph.objects.values())if(n.op==='attitudePath'&&n.refs.satellite===bus&&n.owner!==prior.id)
        mode.add(new Option('Share · '+n.name,n.id));
      mode.value=[...mode.options].some(o=>o.value===was)?was:'off';
    }
    const enabled=!host.hidden&&mode.value!=='off',shared=!Object.hasOwn(choices,mode.value);
    controls.hidden=!enabled||shared;
    sharing.hidden=!enabled||!shared;
    sharing.textContent='Shares the selected spacecraft rotation, settling criteria, hinge motion and exclusion angles. This camera keeps its own fixed mount and field.';
    dynamics.hidden=initial.parentElement.hidden=mode.value==='playback';
    table.hidden=mode.value==='law';
    return enabled;
  }
  mode.onchange=update;
  if(state.mode){host.open=true;if(state.csv)preview();}
  function read(){
    if(!update())return undefined;
    if(!Object.hasOwn(choices,mode.value))return {mode:'shared',source:mode.value};
    const params=Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,input.valueAsNumber]));
    return {...params,mode:mode.value,initial:initial.value,csv:mode.value==='law'?'':csv.value};
  }
  return {update,read};
}
