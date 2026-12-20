import {deliveryControls,normalizeDelivery} from './delivery.mjs';
import {stageNames} from './delivery-coverage.mjs';
import {pathLimits} from './station-horizon.mjs';
import {dispatchPolicies} from './dispatch-order.mjs';

function add(host,tag,text='',cls=''){
  const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;host.append(e);return e;
}
function button(host,text,click){
  const b=add(host,'button',text);b.type='button';b.onclick=click;return b;
}
export function deliveryEditor(figures,addFigure,say){
  const host=document.createElement('section');
  host.id='study-delivery';
  figures.closest('section').append(host);
  const bar=add(host,'div','','mission-row');
  add(bar,'h3','Image delivery');
  const label=add(bar,'label','Store and forward');
  const enabled=add(label,'input');enabled.type='checkbox';enabled.id='delivery-enable';label.prepend(enabled);
  const body=add(host,'div');
  add(body,'p','Select the receiving stations independently of the imaging area. Each image is stored until delivery or expiry. The deadline runs from the end of exposure.','mission-help');
  const stations=add(body,'div','','delivery-stations');
  const effective=add(body,'p','','mission-help');
  const primary=add(body,'div','','study-fields');
  const detail=add(body,'details');
  add(detail,'summary','Scheduling, downlink, pointing and power');
  const planning=add(detail,'div');
  add(planning,'p','Scheduling policy and spacecraft priorities','mission-help');
  const controls=add(planning,'div','','study-fields');
  const policy=add(add(controls,'label','Dispatch competing images'),'select');
  policy.id='delivery-policy';
  for(const [id,label] of Object.entries(dispatchPolicies))policy.add(new Option(label,id));
  const owner=add(add(controls,'label','Spacecraft'),'select');owner.id='delivery-owner';
  const priority=add(add(controls,'label','Image priority'),'input');
  Object.assign(priority,{id:'delivery-priority',type:'number',min:0,step:'any',value:1});
  const priorities=new Map();
  function showPriority(){priority.value=priorities.get(owner.value)??1;}
  owner.onchange=showPriority;
  priority.oninput=()=>{
    if(!owner.value)return;
    if(priority.valueAsNumber===1)priorities.delete(owner.value);
    else priorities.set(owner.value,priority.valueAsNumber);
  };
  add(planning,'p','Priority defaults to 1 per image. Higher values win simultaneous bids under Priority. Priority per byte divides by remaining bytes. A transmission wins a tie against a new exposure. Committed work is never interrupted. Use Compare policies on the result to replay alternatives.','mission-help');
  const secondary=add(detail,'div','','study-fields');
  add(detail,'p','Each spacecraft has one shared pointing system and battery. Change time and settling apply between different instruments or stations. Net recharge is constant. Fixed-rate transfers have no propagation delay. Configured links use the calculated rate and delay.','mission-help');
  const fields=deliveryControls({}).map(({key,label,unit,min,max},i)=>{
    const name=key.slice(9);
    const input=add(add(i<4?primary:secondary,'label',label+' · '+unit),'input');
    Object.assign(input,{type:'number',id:'delivery-'+name,min,max,step:'any'});
    return {input,name};
  });
  const blocks=add(detail,'div');
  let project;
  const stamp=t=>new Date(t).toISOString().slice(0,-1);
  function reservation(r={}){
    const row=add(blocks,'div','','delivery-block');
    const station=add(add(row,'label','Station'),'select');
    for(const t of project.targets)station.append(new Option(t.label,t.id));
    if(r.station)station.value=r.station;
    const dates=['start','end'].map((key,i)=>{
      const input=add(add(row,'label',i?'Until UTC':'From UTC'),'input');
      Object.assign(input,{type:'datetime-local',step:'0.001',value:stamp(r[key]??(i?Math.min(project.end,project.start+3600000):project.start))});
      return input;
    });
    button(row,'Remove',()=>row.remove());
    row.read=()=>({station:station.value,start:dates[0].valueAsNumber,end:dates[1].valueAsNumber});
  }
  button(detail,'＋ Station reservation',()=>reservation());
  const radios=add(detail,'div'),links=[];
  add(detail,'p','The fixed rate applies unless a pair has a link budget. A budget computes usable rate and signal delay from the spacecraft, terminal and radio settings.','mission-help');
  function drawLinks(){
    radios.replaceChildren();
    for(const link of links){
      const row=add(radios,'div','','delivery-block');
      const record=project.records.find(r=>r[0]===link.satId);
      const site=project.targets.find(t=>t.id===link.station);
      add(row,'span',(record?.[1]??'Missing spacecraft')+' → '+(site?.label??'Missing station'));
      button(row,'Edit link',()=>configure(link));
      button(row,'Remove',()=>{links.splice(links.indexOf(link),1);drawLinks();});
    }
  }
  async function configure(link){
    try{
      const {editLink}=await import('./studio-link-panel.mjs');
      const record=project.records.find(r=>r[0]===link.satId);
      const station=project.targets.find(t=>t.id===link.station);
      if(!record||!station)throw Error('Select a spacecraft and a ground station first.');
      editLink(link.profile,profile=>{
        link.profile=profile;
        if(!links.includes(link))links.push(link);
        drawLinks();
      },{record,station,start:project.start,end:project.end});
    }catch(error){say(error.message);}
  }
  const pair=add(detail,'div','','delivery-block');
  const vehicle=add(add(pair,'label','Transmitter'),'select'),receiver=add(add(pair,'label','Receiver'),'select');
  button(pair,'＋ Link budget',()=>{
    const satId=vehicle.value,station=receiver.value;
    if(![...stations.querySelectorAll('input:checked')].some(el=>el.value===station)){
      say('Select this receiving station in Image delivery first.');return;
    }
    configure(links.find(l=>l.satId===satId&&l.station===station)??{satId,station});
  });
  function scope(p,ids=[...stations.querySelectorAll('input:checked')].map(el=>el.value)){
    project=p;stations.replaceChildren();
    const previous=owner.value;
    owner.replaceChildren(...p.records.map(r=>new Option(r[1],r[0])));
    if(p.records.some(r=>r[0]===previous))owner.value=previous;
    showPriority();
    vehicle.replaceChildren(...p.records.map(r=>new Option(r[1],r[0])));
    receiver.replaceChildren(...p.targets.map(t=>new Option(t.label,t.id)));
    for(const t of p.targets){
      const row=add(stations,'label',t.label);
      const input=add(row,'input');
      Object.assign(input,{type:'checkbox',value:t.id,checked:ids.includes(t.id)});row.prepend(input);
    }
    for(const el of blocks.querySelectorAll('select')){
      const old=el.value;
      el.replaceChildren(...p.targets.map(t=>new Option(t.label,t.id)));el.value=old;
    }
    if(!p.targets.length)add(stations,'p','Add a ground point to the scenario first.','mission-help');
    drawLinks();update();
  }
  const status=add(body,'p','','mission-help');
  button(body,'Add stage figures',()=>{
    const existing=new Set([...figures.children].map(el=>el.readFigure().metric));
    const missing=Object.keys(stageNames).filter(key=>!existing.has(key));
    for(const metric of missing)addFigure(figures,{metric,statistic:'mean'});
    figures.dispatchEvent(new Event('change',{bubbles:true}));
    status.textContent='Geometry, visibility, collection and delivery are in Figures of merit below.';
  });
  function update(){
    body.hidden=!enabled.checked;
    for(const el of body.querySelectorAll('input,select'))el.disabled=body.hidden;
  }
  enabled.onchange=update;
  return {
    scope,
    limits(inherit){
      const mask=fields.find(f=>f.name==='minElevation').input.valueAsNumber;
      const ids=[...stations.querySelectorAll('input:checked')].map(el=>el.value);
      effective.textContent=ids.length?'Terminal limits · '+ids.map(id=>{
        const row=pathLimits(project,['point:'+id],{mask,inherit});
        return (project.targets.find(t=>t.id===id)?.label??id)+' · '+row.summary;
      }).join(' / '):'Select at least one receiving station.';
    },
    show(p,raw){
      enabled.checked=!!raw;blocks.replaceChildren();
      policy.value=raw?.policy??'deadline';
      priorities.clear();
      for(const row of raw?.priorities??[])priorities.set(row.satId,row.priority);
      links.splice(0,links.length,...structuredClone(raw?.links??[]));
      scope(p,raw?.stations??[]);
      deliveryControls(raw??{}).forEach(({value},i)=>fields[i].input.value=value);
      for(const r of raw?.blackouts??[])reservation(r);
      status.textContent='A frame shared by several grid centers uses storage once. The scheduler assigns the earliest feasible activities and may split a transfer across contacts.';
      update();
    },
    read(){
      if(!enabled.checked)return {};
      const raw=Object.fromEntries(fields.map(({input,name})=>[name,input.valueAsNumber]));
      raw.stations=[...stations.querySelectorAll('input:checked')].map(input=>input.value);
      raw.blackouts=[...blocks.children].map(row=>row.read());
      raw.links=links;
      if(policy.value!=='deadline')raw.policy=policy.value;
      raw.priorities=Array.from(priorities,([satId,priority])=>({satId,priority}));
      return {delivery:normalizeDelivery(raw)};
    }
  };
}
