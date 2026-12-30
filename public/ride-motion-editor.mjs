import {validateMotion} from './ride-motion.mjs';

// This editor changes the rendered model only. A Studio edit is a normal
// workspace transaction, whereas an Explorer preference is local to one ID.
export function motionEditor(panel,now,apply){
  const find=k=>panel.querySelector('[data-motion="'+k+'"]');
  const mode=find('mode'),message=find('status'),epoch=find('epoch');
  const fields={rateDegS:'Body rates · °/s',inertiaKgM2:'Principal inertia · kg m²',
    quaternion:'Model → TEME · unit quaternion',torqueNm:'Body torque · N m'};
  const vectors={},original=new WeakMap();
  for(const [key,title] of Object.entries(fields)){
    const label=document.createElement('fieldset'),legend=document.createElement('legend');
    legend.textContent=title;label.append(legend);
    vectors[key]=[...(key==='quaternion'?'XYZW':'XYZ')].map(axis=>{
      const wrap=document.createElement('label'),input=document.createElement('input');
      input.type='number';input.step='any';input.setAttribute('aria-label',title+' '+axis);
      input.dataset.motion=key+axis;
      wrap.append(axis,input);label.append(wrap);return input;
    });
    find('vectors').append(label);
  }
  function update(){
    find('pulse').hidden=mode.value!=='tumble';
    find('arc').hidden=mode.value!=='measured';
    find('clock').hidden=find('pulse').hidden&&find('arc').hidden;
    message.textContent='';
  }
  const stamp=t=>new Date(t).toISOString();
  const reset=find('reset'),save=find('apply');
  let current;
  function load(motion,studio){
    current=motion;
    const values={...motion.defaults,...motion.spec};
    mode.value=motion.spec.mode;
    find('scope').textContent=studio?'This object in this Studio window · display only':'This object on this browser · display only';
    // Keep the original precision when editing another parameter. A tiny
    // change in the initial rate can accumulate many turns since epoch.
    for(const [key,inputs] of Object.entries(vectors))inputs.forEach((input,i)=>{
      const raw=values[key][i];
      const compact=String(+raw.toPrecision(key==='quaternion'?4:6));
      input.value=compact;
      input.title=String(raw);
      original.set(input,raw);
      input.onfocus=()=>{if(original.has(input))input.value=String(raw)};
      input.onblur=()=>{if(original.has(input))input.value=compact};
      input.oninput=()=>{input.title=input.value;original.delete(input)};
    });
    epoch.value=stamp(values.epoch);
    find('duration').value=values.durationSec;
    find('csv').value=values.csv??'';
    update();
  }
  function read(){
    const value={mode:mode.value};
    if(['measured','tumble'].includes(mode.value)){
      if(!epoch.value.trim().endsWith('Z'))throw Error('Enter an ISO UTC time ending in Z.');
      value.epoch=Date.parse(epoch.value);
    }
    if(mode.value==='measured')value.csv=find('csv').value;
    if(mode.value==='tumble'){
      for(const [key,inputs] of Object.entries(vectors))value[key]=inputs.map(i=>original.get(i)??i.valueAsNumber);
      value.durationSec=find('duration').valueAsNumber;
    }
    validateMotion(value);
    return value;
  }
  mode.onchange=update;
  find('now').onclick=()=>epoch.value=stamp(now());
  find('file').onchange=async e=>{
    const file=e.target.files[0],source=current;e.target.value='';
    if(!file)return;
    try{
      if(file.size>1024*1024)throw Error('Use a CSV up to 1 MiB.');
      const data=await file.text();
      if(source===current)find('csv').value=data;
    }catch(err){message.textContent=err.message}
  };
  async function commit(clear){
    save.disabled=reset.disabled=true;
    try{
      await apply(clear?{mode:'auto'}:read());
      message.textContent=clear?'Automatic motion restored.':'Applied to this object.';
    }catch(err){message.textContent=err.message}
    finally{save.disabled=reset.disabled=false}
  }
  reset.onclick=()=>commit(true);
  save.onclick=()=>commit(false);
  return {load};
}
