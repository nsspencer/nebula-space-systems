import {buildGraph,isEvent} from './lab-engine.mjs';
import {pathLimits,inspectPathLimits,radioLimits} from './station-horizon.mjs';
import {makeNode} from './studio-script.mjs';
import {newId} from './scenario-contract.mjs';
import {chainDefaults,routeId,checkChain,serviceWindows,chainResults} from './chain-model.mjs';
import {csvTable} from './figures.mjs';
import {rfExport,propertyRows,radioSource} from './rf-export.mjs';
import {captureRun} from './run-manifest.mjs';
import {calculationDefaults} from './workspace-view.mjs';
import {radioAxes,radioObservables,normalizeLink,signalWidth} from './studio-link-budget.mjs';
import {editLink} from './studio-link-panel.mjs';
import {linkContext,antennaSettings,resolvedProfile,radioContext} from './rf-paths.mjs';
import {assignmentKeys,selectedRefs,hardware,withEquipment,clearLinkedMounts} from './rf-equipment.mjs';

// A copied profile is independent. Linked mounts are physical objects and can
// be reused only on their original parent. Reversing both endpoints swaps
// their roles. A mount chosen on a new endpoint takes priority over a stale ID.
export function fitLinkMounts(raw,txAntennas,rxAntennas,current){
  const profile=normalizeLink(raw),cleared=[];
  for(const [key,other,options] of [['txAntenna','rxAntenna',txAntennas],['rxAntenna','txAntenna',rxAntennas]]){
    const linked=raw?.[key+'Id'];
    const mount=options.find(n=>n.id===linked||n.id===raw?.[other+'Id'])??
      (linked&&options.find(n=>n.id===current?.[key+'Id']));
    if(mount){
      profile[key+'Id']=mount.id;
      profile[key]=mount.antenna;
    }else if(linked){
      delete profile[key+'Id'];delete profile[key];
      cleared.push(key);
    }
  }
  return {profile,cleared};
}

// Generate ordinary Workbench fields for every hop and route. Their output
// IDs remain stable when editing a chain or binding it to a report style.
export function defineChain(project,options,insertId){
  const g=buildGraph(project),lab=structuredClone(g.lab);
  const id=options.id??insertId??'chain-'+newId().slice(0,12);
  if(insertId&&(options.id||g.items.has(insertId)))throw Error('Choose an unused link ID.');
  if(options.id&&!g.items.get(id)?.chain)throw new Error('Choose an existing chain.');
  const name=options.name?.trim();
  if(!name||name.length>100)throw new Error('Give the chain a name up to 100 characters.');
  const spec={...chainDefaults,paths:structuredClone(options.paths)};
  for(const k of Object.keys(chainDefaults))if(options[k]!=null)spec[k]=options[k];
  checkChain(spec,g.objects);
  const {mask,maxRangeKm,mode,bitRateMbps,requiredDb,lossDb,zenithLossDb}=spec;
  lab.nodes=lab.nodes.filter(n=>n.id!==id&&n.owner!==id);
  function part(key,op,label,refs={},params={}){
    const node=makeNode(key,op,{name:(name.slice(0,41)+' · '+label).slice(0,100),refs,params});
    if(op==='access')node.inheritConstraints=true;
    node.owner=id;lab.nodes.push(node);return key;
  }
  const routes=spec.paths.map(({nodes,legs},i)=>{
    const path=routeId(id,i),route='Route '+(i+1);
    let service,margin,delay;
    for(const [j,leg] of legs.entries()){
      const from=nodes[j],to=nodes[j+1],key=path+'-hop'+(j+1),title=route+' · Hop '+(j+1);
      const hop=(suffix,op,label,refs,params)=>part(key+'-'+suffix,op,title+' · '+label,refs,params);
      let active=hop('geometry','access','Line of sight',{from,to},{mask,maxRangeKm});
      const add=(suffix,gate)=>{active=hop(suffix,'and','Gate '+suffix,{a:active,b:gate});};
      if(leg.gate){
        if(!isEvent(g.items.get(leg.gate))||g.walk(leg.gate).has(id))throw new Error('Choose a constraint independent of this chain.');
        add('constraint',leg.gate);
      }
      let signal;
      if(mode==='adaptive'){
        const profile=leg.profile=normalizeLink(leg.profile);
        const params=Object.fromEntries(radioAxes.map(k=>[k,profile[k]]));
        const refs={satellite:from,station:to,...selectedRefs(profile)};
        if(j>0)refs.upstream=path+'-hop'+j+'-rate';
        // Keep one authoritative copy of each mount, even for measured tables.
        clearLinkedMounts(profile,refs);
        for(const k of ['txAntenna','rxAntenna'])if(profile[k+'Id']){
          refs[k]=profile[k+'Id'];delete profile[k];
        }
        const passive=profile.service==='passive';
        const rate=hop('rate','downlinkRate',passive?'Receiver settings':'Usable rate',refs,params);
        lab.nodes.at(-1).downlink=profile;
        for(const [quantity,[label]] of Object.entries(radioObservables)){
          const field=hop(quantity,'downlinkValue',label,{rate});
          lab.nodes.at(-1).quantity=quantity;
          if(quantity==='marginDb')margin=margin?hop('weak','arithmetic','Lowest margin so far',{a:margin,b:field},{operator:'min'}):field;
          if(quantity==='delayMs')signal=field;
        }
        add('quality',hop('pass','threshold',passive?'Receiver threshold met':'Receiver locked',
          {value:key+'-qualified'},{relation:'gte',threshold:0.5}));
      }else signal=hop('delay','delay','Light time',{from,to});
      delay=delay?hop('sum','arithmetic','Cumulative delay',{a:delay,b:signal},{operator:'add'}):signal;
      if(mode==='radio'){
        const {tx,rx}=leg;
        add('transmit',tx);add('receive',rx);
        // Both radio devices must name the same nominal carrier. Tracking
        // of Doppler within the receiver is assumed in this simple model.
        const delta=hop('delta','expression','Nominal mismatch',{a:tx+'-carrier',b:rx+'-carrier'},{formula:'abs(a-b)',unit:'MHz'});
        add('tuned',hop('match','threshold','Carriers match',{value:delta},{relation:'lte',threshold:1e-9}));
        const refs={from,to,'parameter-frequencyMHz':tx+'-carrier','parameter-txPowerW':tx+'-power',
          'parameter-txGainDbi':tx+'-gain','parameter-rxGainDbi':rx+'-gain','parameter-noiseK':rx+'-noise'};
        const site=g.items.get(from).point?from:g.items.get(to).point?to:null;
        if(site&&zenithLossDb>0){
          const elevation=hop('elevation','elevation','Elevation',{from:site,to:from===site?to:from});
          const loss=hop('loss','constant','Other loss',{}, {value:lossDb,unit:'dB'});
          const zenith=hop('zenith','constant','Zenith loss',{}, {value:zenithLossDb,unit:'dB'});
          refs['parameter-lossDb']=hop('slant','calculate','Slant and fixed loss',{el:elevation,loss,zenith},
            {unit:'dB',formula:'loss+zenith/max(0.1,sin(el))'});
        }
        const link=hop('margin','linkMargin','Link margin',refs,{bitRateMbps,requiredDb,lossDb});
        add('quality',hop('pass','threshold','Link closes',{value:link},{relation:'gte',threshold:0}));
        margin=margin?hop('weak','arithmetic','Lowest margin so far',{a:margin,b:link},{operator:'min'}):link;
      }
      const legActive=hop('active','and','Service',{a:active,b:active});
      service=service?hop('through','and','Simultaneous service',{a:service,b:legActive}):legActive;
    }
    part(path+'-delay','formula',route+' · End-to-end delay',{a:delay},{formula:'a',unit:'ms'});
    if(margin)part(path+'-margin','formula',route+' · Weakest link margin',{a:margin},{formula:'a',unit:'dB'});
    return part(path,'and',route+' · Available',{a:service,b:service});
  });
  let source=routes[0];
  for(let i=1;i<routes.length;i++)source=part(id+'-union'+i,'or','Routes 1–'+(i+1),{a:source,b:routes[i]});
  const root=makeNode(id,'minDuration',{name,refs:{source},params:{seconds:spec.seconds}});
  root.chain=spec;lab.nodes.push(root);
  buildGraph({...project,lab});
  return {id,lab};
}

export function chainEditor(ctx,id,rf=false,inspect=false){
  const {graph:g,windowFor,select,input,btn,el}=ctx;
  const object=id&&g.items.get(id),prior=object?.chain;
  const w=windowFor('chain',prior?'Chain properties':rf?'New RF link':'New relay chain','wide');
  w.propertyId=id;
  const p=ctx.project,items=[...g.objects.values()],base=items.filter(o=>o.point||o.record);
  if(!base.some(o=>o.record)||base.length<2){
    el(w.body,'p','Insert a spacecraft and a second spacecraft or location to build a link.');
    btn(w.body,'Insert object…',()=>{w.close();ctx.insert();});return;
  }
  const split=el(w.body,'div','','sd-access-layout'),host=el(split,'div'),summary=el(split,'div','','sd-summary');
  const direct=rf||prior?.mode==='adaptive',routeHost=direct?summary:host;
  const list=nodes=>Object.fromEntries(nodes.map(n=>[n.id,n.name]));
  const endpoints=list(base),first=prior?.paths[0].nodes;
  const selected=g.objects.get(ctx.selected);
  const selectedAntenna=selected?.op==='rfAntenna'?selected:null;
  const equipment=!prior&&rf&&selected?.hardware?selected:null;
  const receiver=['rfFrontEnd','rfReceiver','rfChannel'].includes(equipment?.op);
  const other=id=>base.find(o=>o.id!==id&&o.type!==g.items.get(id).type)?.id??base.find(o=>o.id!==id).id;
  const defaultFrom=receiver?other(equipment.refs.parent):equipment?.refs.parent??selectedAntenna?.refs.parent??
    (Object.hasOwn(endpoints,ctx.selected)?ctx.selected:base[0].id);
  const name=input(host,'Name','name',object?.name??(rf?'RF link':'Relay service'),'text',{maxLength:100});
  const pair=el(host,'div','','sd-pair');
  const from=select(pair,'From','from',endpoints,first?.[0]??defaultFrom);
  const to=select(pair,'To','to',endpoints,first?.at(-1)??(receiver?equipment.refs.parent:other(from.value)));
  const mode=select(host,'Service requirement','mode',{geometry:'Geometric access',radio:'Radio · regenerative relay',adaptive:'RF link · data or passive reception'},prior?.mode??(rf?'adaptive':'geometry'));
  const fields={},settings=el(host,'div','','sd-pair');
  const number=(where,k,label,defaultValue)=>fields[k]=input(where,label,k,prior?.[k]??defaultValue??chainDefaults[k],'number');
  number(settings,'mask','Minimum elevation · °',p.mask);
  number(settings,'maxRangeKm','Range · km (0 = off)');
  number(settings,'seconds','Minimum continuous · s');
  const radio=el(host,'div','','sd-pair');
  number(radio,'bitRateMbps','Data rate · Mbit/s');
  number(radio,'requiredDb','Required Eb/N₀ · dB');
  number(radio,'lossDb','Other loss per hop · dB');
  number(radio,'zenithLossDb','Zenith loss · dB');
  const routes=el(routeHost,'div'),drafts=prior?structuredClone(prior.paths):[{nodes:[from.value,to.value],legs:[{}]}];
  if(equipment){
    const child=n=>n&&items.find(item=>item.hardware&&item.refs.device===n.id);
    const part=equipment.op==='rfFrontEnd'?child(child(equipment)):assignmentKeys.includes(equipment.op)?equipment:child(equipment);
    if(part){
      const p={[part.op+'Id']:part.id};
      if(part.op==='rfSignal'){
        p.rxMHz=part.params.frequencyMHz;
        p.service=part.hardware.service;
      }
      if(part.op==='rfChannel')p.frequencyMHz=part.params.rxMHz;
      drafts[0].legs[0].profile=p;
    }else el(host,'p','Create a '+(receiver?'channel':'signal')+' on '+equipment.name+' in RF equipment to assign it to this link.','sd-warning');
  }
  if(!prior&&rf&&selectedAntenna){
    const antenna=antennaSettings(selectedAntenna);
    drafts[0].legs[0].profile={txAntennaId:selectedAntenna.id,txAntenna:antenna,frequencyMHz:antenna.frequencyMHz};
  }
  // Restore promoted design values from the calculation fields.
  if(prior?.mode==='adaptive')for(const [i,path] of drafts.entries()){
    path.legs.forEach((leg,j)=>{
      const rate=g.objects.get(routeId(id,i)+'-hop'+(j+1)+'-rate');
      if(rate)leg.profile=resolvedProfile(rate,key=>g.objects.get(key));
    });
  }
  let automaticName=!prior&&rf;
  name.oninput=()=>automaticName=false;
  const usedNames=new Set(items.map(n=>n.name));
  const templates={};
  for(const owner of items)if(owner.chain?.mode==='adaptive'){
    for(const [index,path] of owner.chain.paths.entries()){
      for(let j=0;j<path.legs.length;j++){
        const rate=g.objects.get(routeId(owner.id,index)+'-hop'+(j+1)+'-rate');
        if(!rate)continue;
        const route=owner.chain.paths.length>1?' · Route '+(index+1):'';
        const frequency=resolvedProfile(rate,key=>g.objects.get(key)).frequencyMHz;
        templates[rate.id]=owner.name+route+' · '+frequency+' MHz · '+path.nodes.slice(j,j+2).map(x=>endpoints[x]).join(' → ');
      }
    }
  }
  const notices=new WeakMap(),limitSources=new WeakMap();
  const choices=parent=>items.filter(n=>n.op==='rfAntenna'&&n.refs.parent===parent)
    .map(n=>({id:n.id,name:n.name,antenna:antennaSettings(n)}));
  function editProfile(card,leg,i,a,b,priorHop){
    const context=linkContext(g.objects.get(a),g.objects.get(b));
    const kind=context.uplink?'Uplink':context.peer?'Crosslink':'Downlink';
    const txAntennas=choices(a),rxAntennas=choices(b);
    const fit=fitLinkMounts(leg.profile,txAntennas,rxAntennas);
    const get=key=>g.objects.get(key),draft=fit.profile;
    const assignments=el(card,'div','','sd-pair');
    for(const key of assignmentKeys){
      const parent=key==='rfSignal'?a:key==='rfChannel'?b:null;
      const options=items.filter(n=>n.op===key&&(!parent||n.refs.parent===parent));
      if(!options.some(x=>x.id===draft[key+'Id'])){
        delete draft[key+'Id'];
        if(key==='rfSignal')delete draft.emissionMode;
      }
      if(!options.length)continue;
      const pick=select(assignments,hardware[key].label,key+'-'+i,{'':'Local profile',...list(options)},draft[key+'Id']??'');
      pick.required=false;
      pick.onchange=()=>{
        if(pick.value)leg.profile[key+'Id']=pick.value;
        else delete leg.profile[key+'Id'];
        draw();
      };
    }
    const refs={satellite:a,station:b,...selectedRefs(draft)};
    const profile=leg.profile=normalizeLink(withEquipment(draft,refs,get));
    const full={...context,...radioContext({refs},get,profile)};
    if(priorHop)full.upstream=priorHop;
    const txMount=!!refs.rfSignal,rxMount=!!refs.rfChannel;
    if(Object.keys(selectedRefs(profile)).length)el(card,'p','Shared settings are edited in RF equipment. Choose Local profile to detach and retain a copy.','sd-source');
    if(fit.cleared.length)notices.set(leg,{cleared:fit.cleared});
    if(Object.keys(templates).length){
      const row=el(card,'div','','sd-actions');
      const source=select(row,'Reuse saved profile','reuse-'+i,{'':'Choose a link…',...templates},'');
      source.id='chain-reuse-'+i;
      source.required=false;
      source.parentElement.style.cssText='flex:1;min-width:0;margin:0';
      const copy=btn(row,'Copy profile',()=>{
        const saved=g.objects.get(source.value);
        const raw=resolvedProfile(saved,key=>g.objects.get(key));
        for(const key of assignmentKeys)delete raw[key+'Id'];
        delete raw.emissionMode;
        const next=fitLinkMounts(raw,txAntennas,rxAntennas,profile);
        leg.profile=next.profile;
        notices.set(leg,{cleared:next.cleared,copied:g.objects.get(saved.owner).name});
        draw();
      });
      copy.id='chain-copy-'+i;copy.disabled=true;
      copy.style.alignSelf='end';
      copy.title='Replace this draft profile, including timing, weather and additional signals. Keep the endpoints and route constraints.';
      source.onchange=()=>{copy.disabled=!source.value;source.title=templates[source.value]??'';};
    }
    const note=notices.get(leg);
    if(note?.copied)el(card,'p','Copied '+note.copied+' with timing and weather.'+(profile.signals.length?
      ' Also copied '+profile.signals.length+' additional signal'+(profile.signals.length===1?'':'s')+'.':''),'sd-source');
    const pair=el(card,'div','','sd-pair');
    for(const [side,label,options] of [['tx','Transmit antenna',txAntennas],['rx','Receive antenna',rxAntennas]]){
      const key=side+'Antenna',id=profile[key+'Id'];
      if(!options.length&&!profile[key])continue;
      const embedded=profile[key]&&!id;
      const pick=select(pair,label,'mount-'+side+'-'+i,{'':'Inline pattern',...(embedded?{'*snapshot':'Embedded antenna'}:{}),...list(options)},embedded?'*snapshot':id);
      pick.id='chain-'+side+'-'+i;
      pick.disabled=Boolean(side==='tx'?txMount:rxMount);
      pick.required=false;
      pick.onchange=()=>{
        const choice=options.find(o=>o.id===pick.value);
        if(choice){profile[key+'Id']=choice.id;profile[key]=choice.antenna;}
        else {delete profile[key+'Id'];delete profile[key];}
        if(note)note.cleared=note.cleared.filter(k=>k!==key);
        draw();
      };
    }
    if(note?.cleared.length){
      const which=note.cleared.length===2?'Both endpoints':note.cleared[0]==='txAntenna'?'Transmitter':'Receiver';
      el(card,'p',which+' switched to inline settings. The previous antenna belongs to a different object. Review the pattern before saving.','sd-warning');
    }
    el(card,'p',kind+' · '+profile.frequencyMHz+' MHz · '+(profile.service==='passive'?
      'Passive · '+signalWidth(profile)+' MHz occupied':profile.symbolsMbaud+' Mbaud · '+profile.waveform));
    btn(card,'Edit '+kind.toLowerCase()+' & analyze passes',()=>editLink(profile,v=>{
      leg.profile=v;notices.delete(leg);draw();mode.dispatchEvent(new Event('input',{bubbles:true}));
    },{...full,txMount,rxMount,txAntennas,rxAntennas,start:p.start,end:p.end,
      routeLimits:pathLimits(p,[a,b],{mask:fields.mask.valueAsNumber,maxRangeKm:fields.maxRangeKm.valueAsNumber}).summary})).id='chain-profile-'+i;
    return {...full,profile};
  }
  function draw(){
    routes.replaceChildren();
    if(automaticName){
      const short=key=>endpoints[key].length<=44?endpoints[key]:endpoints[key].slice(0,43)+'…';
      const label=short(from.value)+' → '+short(to.value);
      name.value=label;
      for(let n=2;usedNames.has(name.value);n++)name.value=label+' ('+n+')';
    }
    radio.hidden=mode.value!=='radio';
    if(!radio.hidden)el(routes,'p','Select paired transmitters and receivers on each hop. Nominal frequencies must match. Zenith loss scales with air mass, capped at 10×.');
    drafts.forEach(({nodes,legs},i)=>{
      nodes[0]=from.value;nodes[nodes.length-1]=to.value;
      const card=el(routes,'fieldset'),line=el(card,'legend','Route '+(i+1));
      line.title='Highest available route in this list is preferred.';
      for(let j=1;j<nodes.length-1;j++){
        const row=el(card,'div','','sd-pair');
        const relay=select(row,'Relay '+j,'relay-'+i+'-'+j,endpoints,nodes[j]);
        relay.onchange=()=>{nodes[j]=relay.value;draw();};
        btn(row,'Remove relay',()=>{nodes.splice(j,1);legs.splice(j-1,2,{});draw();});
      }
      const controls=el(card,'div','','sd-actions');
      const next=base.find(o=>o.record&&!nodes.includes(o.id))??base.find(o=>!nodes.includes(o.id));
      btn(controls,'Add relay',()=>{nodes.splice(-1,0,next.id);legs.push({});draw();}).disabled=!next||nodes.length>=7;
      let priorHop;
      if(i)btn(controls,'Move up',()=>{drafts.splice(i-1,0,drafts.splice(i,1)[0]);draw();});
      if(drafts.length>1)btn(controls,'Remove route',()=>{drafts.splice(i,1);draw();});
      for(const [j,leg] of legs.entries()){
        const a=nodes[j],b=nodes[j+1];
        el(card,'h3',(j+1)+' · '+endpoints[a]+' → '+endpoints[b]);
        const hint=el(card,'p','','sd-source');
        hint.dataset.endpoints=JSON.stringify([a,b]);
        limitSources.set(hint,leg);
        function bind(key,label,options){
          const control=select(card,label,key+'-'+i+'-'+j,options,leg[key]);
          leg[key]=control.value;
          control.onchange=()=>{leg[key]=control.value;showLimits();};
        }
        bind('gate','Additional constraint',{'':'None',...list(items.filter(n=>{
          if(!isEvent(n)||n.owner||n.id===id||id&&g.walk(n.id).has(id))return false;
          const d=n.device,s=n.relationship;
          return (!d&&!s)||[d?.parent??s?.from,d?.target??s?.to].every(x=>x===a||x===b);
        }))});
        if(mode.value==='adaptive'){
          const left=g.objects.get(a),right=g.objects.get(b);
          if(a===b||!left?.record&&!right?.record)el(card,'p','Choose two distinct endpoints including a spacecraft.');
          else priorHop=editProfile(card,leg,j?i+'-'+j:i,a,b,priorHop);
        }else if(mode.value==='radio'){
          for(const [key,kind,parent,target] of [['tx','transmitter',a,b],['rx','receiver',b,a]]){
            const options=items.filter(n=>n.device?.kind===kind&&n.device.parent===parent&&n.device.target===target);
            bind(key,key==='tx'?'Transmitter':'Receiver',options.length?list(options):{'':'Create '+kind+' on '+endpoints[parent]});
          }
        }
      }
    });
    showLimits();
  }
  function showLimits(){
    for(const row of routes.querySelectorAll('[data-endpoints]')){
      const hint=pathLimits(p,JSON.parse(row.dataset.endpoints),{mask:fields.mask.valueAsNumber,maxRangeKm:fields.maxRangeKm.valueAsNumber});
      const leg=limitSources.get(row),details=['Effective limits · '+hint.summary];
      if(mode.value==='adaptive')details.push(radioLimits(leg.profile,hint.hasGround));
      for(const key of mode.value==='radio'?['tx','rx','gate']:['gate']){
        const id=leg[key],node=g.items.get(id);
        if(!node)continue;
        const paths=inspectPathLimits(p,g,id);
        details.push(node.name+' · '+(paths.map(v=>v.summary).join(' / ')||'additional condition'));
      }
      if(mode.value!=='geometry')details.push('Service also requires the RF gates. Raw radio observables may exist outside service.');
      row.textContent=details.join(' · ');
    }
  }
  settings.addEventListener('input',showLimits);
  from.onchange=to.onchange=draw;
  mode.onchange=draw;
  draw();
  btn(routeHost,'Add alternative route',()=>{
    if(drafts.length>=6)throw new Error('Use up to six routes.');
    drafts.push({nodes:[from.value,to.value],legs:[{}]});draw();
  });
  const actions=direct?el(w.shell,'div','','sd-actions sd-access-footer'):el(host,'div','','sd-actions');
  const insertId=id?undefined:'chain-'+newId().slice(0,12);
  function prepare(){
    if(g!==ctx.graph)throw new Error('Scenario changed. Reopen the chain and check its inputs.');
    const paths=drafts.map(({nodes,legs})=>({nodes,legs:legs.map(({tx,rx,profile,gate})=>mode.value==='radio'?{tx,rx,gate}:
      mode.value==='adaptive'?{profile:normalizeLink(profile),gate}:{gate})}));
    const {id:key,lab}=defineChain(p,{id,name:name.value,mode:mode.value,paths,...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.valueAsNumber]))},insertId);
    return {project:{...ctx.snapshot(),lab},id:key};
  }
  async function save(pin){
    const result=prepare();
    await ctx.change(result.project,result.id,'Relay chain · '+name.value);
    w.close();
    if(pin){await ctx.pin(result.id);chainEditor(ctx,result.id,false,true);}
  }
  btn(actions,id?'Apply changes':rf?'Insert RF link':'Insert chain',()=>save(false),'primary');
  btn(actions,'Save & inspect',()=>save(true));
  btn(actions,'Show script',()=>ctx.reviewEdit(prepare().project,'Save link · '+name.value));
  let help=summary;
  if(direct){
    el(host,'h3','RF analysis');
    el(host,'p','From transmits. To receives. Use Insert → RF antenna for shared models. Passive reception applies power and SINR limits without decoding data.','sd-source');
    if(prior){
      const tools=el(host,'div','','sd-actions');
      btn(tools,'Spectrum analyzer…',async()=> (await import('./rf-spectrum-panel.mjs')).openSpectrum(ctx,routeId(id,0)+'-hop1-rate'));
      btn(tools,'RF coverage & trades…',async()=> (await import('./rf-studio.mjs')).openRFStudy(ctx,id));
      btn(tools,'Receiver operations…',async()=> (await import('./rf-operations.mjs')).openRFOperations(ctx,routeId(id,0)+'-hop1-rate'));
    }else{
      el(host,'p','Use one RF link per transmitter. Add an alternative route to compare profiles between the same endpoints. Save & inspect pins the link on the timeline.','sd-source');
    }
    help=el(host,'details','','sd-source');
    el(help,'summary','How route constraints work');
  }
  if(!direct)el(summary,'h3','Simultaneous service');
  el(help,'p','Each route requires every hop at the same instant. The first available route wins. Minimum duration applies to the union after handovers. No storage or relay processing delay is included.');
  el(help,'p','Endpoint limits also apply. Select an existing station device as a hop constraint to include its terrain mask and field of view. Delay and radio margins are raw values. Use the route interval to filter them.');
  if(!prior){
    if(!direct)el(summary,'p','Add a relay for a multihop path. Add an alternative to compare routes between the same endpoints. Save & inspect opens the service intervals and pins the chain on the timeline.');
    return;
  }
  const heading=el(summary,'h3','Saved service intervals');
  heading.tabIndex=-1;
  const reveal=target=>{
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start',inline:'nearest'});
  };
  if(direct){
    btn(actions,'Inputs',()=>reveal(name));
    btn(actions,'Results',()=>reveal(heading));
  }
  const dirty=el(summary,'p','Saved results below exclude pending changes.','sd-warning');
  dirty.hidden=true;
  split.addEventListener('input',e=>{if(host.contains(e.target)||routes.contains(e.target))dirty.hidden=false;});
  routes.addEventListener('click',e=>{if(e.target.closest('button'))dirty.hidden=false;});
  const step=input(summary,'Search step · s','step',calculationDefaults(p).eventStep,'number',{min:.1,max:86400});
  const result=el(summary,'div');
  result.setAttribute('aria-label','Service analysis');
  result.setAttribute('role','region');
  let generation=0;
  async function compute(){
    const request=++generation;
    result.textContent='Finding simultaneous intervals…';
    try{
      const ids=prior.paths.map((_,i)=>routeId(id,i));
      const eventStep=step.valueAsNumber;
      const manifest=captureRun(p,g,id,{eventStep,boundaryMs:1,model:'Route availability'});
      const chain=await chainResults(ctx,p,id,eventStep);
      if(!result.isConnected||request!==generation)return;
      result.replaceChildren();
      const windows=serviceWindows(chain.yes,chain.routes);
      const duration=rows=>rows.reduce((s,x)=>s+x.end-x.start,0);
      const count=(n,word)=>n+' '+word+(n===1?'':'s');
      el(result,'strong',count(chain.yes.length,'contact')+' · '+(duration(chain.yes)/60000).toFixed(2)+' min · '+count(windows.filter(x=>x.handover).length,'handover'));
      el(result,'p','Unknown time · '+((p.end-p.start-duration(chain.known))/60000).toFixed(2)+' min');
      for(const [i,path] of prior.paths.entries()){
        el(result,'h3','Route '+(i+1)+' · '+path.nodes.map(n=>endpoints[n]).join(' → '));
        const row=el(result,'div','','sd-actions');
        btn(row,'Intervals',()=>ctx.run({id:ids[i]}));
        btn(row,'Delay',()=>ctx.run({id:ids[i]+'-delay'}));
        if(prior.mode==='radio')btn(row,'Weakest margin',()=>ctx.run({id:ids[i]+'-margin'}));
        if(prior.mode==='adaptive')btn(row,'Link margin',()=>ctx.run({id:ids[i]+'-margin'}));
        if(prior.mode==='adaptive'){
          const key=ids[i]+'-hop1-';
          if(path.legs[0].profile?.service!=='passive')btn(row,'Usable rate',()=>ctx.run({id:key+'rate'}));
          btn(row,'Received power',()=>ctx.run({id:key+'powerDbw'}));
          if(g.objects.has(key+'sinrDb'))btn(row,'SINR',()=>ctx.run({id:key+'sinrDb'}));
        }
        btn(row,'Pin route',()=>ctx.pin(ids[i]));
        el(result,'p','Available '+(duration(chain.routes[i])/60000).toFixed(2)+' min · selected '+(duration(windows.filter(r=>r.path===i))/60000).toFixed(2)+' min');
      }
      const iso=t=>new Date(t).toISOString();
      const service=()=>[['Start UTC','End UTC','Route','Handover','Seconds'],...windows.map(r=>[iso(r.start),iso(r.end),r.path+1,r.handover,(r.end-r.start)/1000])];
      radioSource(result,manifest);
      rfExport(result,'Route results',{
        service:{label:'Selected service intervals',source:()=>({rows:service()})},
        routes:{label:'All route opportunities',source:()=>({rows:[
          ['route','endpoints','start_utc','end_utc','duration_s'],
          ...chain.routes.flatMap((items,i)=>items.map(r=>[i+1,prior.paths[i].nodes.map(n=>endpoints[n]).join(' → '),iso(r.start),iso(r.end),(r.end-r.start)/1000]))
        ]})},
        totals:{label:'Route summary',source:()=>({rows:[
          ['route','hops','available_s','selected_s','handovers_in'],
          ...chain.routes.map((items,i)=>[i+1,prior.paths[i].legs.length,duration(items)/1000,duration(windows.filter(r=>r.path===i))/1000,windows.filter(r=>r.path===i&&r.handover).length])
        ]})},
        chain:{label:'Saved route properties',source:()=>({rows:propertyRows(prior)})}
      });
      if(!windows.length){el(result,'p','No simultaneous service. Inspect each hop under Routes & links.');return;}
      btn(result,'Export service CSV',()=>{
        const data=csvTable(service());
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'text/csv'}));
        a.download='relay-service-'+manifest.revision+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      });
      el(result,'p','Select a start time to seek.'+(windows.length>100?' First 100 intervals shown. CSV includes all intervals.':''));
      const table=el(result,'table');
      for(const title of ['Start UTC','Route','Seconds'])el(table,'th',title);
      for(const row of windows.slice(0,100)){
        const tr=el(table,'tr');
        btn(el(tr,'td'),iso(row.start).slice(5,19).replace('T',' '),()=>ctx.seek(row.start));
        el(tr,'td',String(row.path+1)+(row.handover?' ↪':''));
        el(tr,'td',((row.end-row.start)/1000).toFixed(2));
      }
    }catch(e){if(request===generation)result.textContent=e.message;}
    finally{
      if(request===1&&inspect&&heading.isConnected&&document.activeElement===heading)reveal(heading);
    }
  }
  btn(summary,'Recompute',compute);
  if(inspect)requestAnimationFrame(()=>{if(heading.isConnected)reveal(heading);});
  void compute();
}
