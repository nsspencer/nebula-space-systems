import {readAccess,defineAccess,fieldsFor,materialize,existingProvider,providerIndex,reportStyle,bindStyle,providerInputs,configureProvider,providerUsers} from './studio-catalog.mjs';
import {readTools} from './calculation-library.mjs';
import {operations} from './component-catalog.mjs';
import {carrierOptions} from './studio-link-budget.mjs';
import {isEvent} from './lab-engine.mjs';
import {makeNode} from './studio-script.mjs';
import {coverageFields,spatialEditor} from './studio-study.mjs';
import {newId} from './scenario-contract.mjs';
import {conversions,reportPager} from './studio-chart.mjs';
import {reportBudget} from './studio-time.mjs';
import {download,exportView} from './studio-plot.mjs';
import {runExport} from './run-manifest.mjs';
import {pathLimits,profileText} from './station-horizon.mjs';
import {calculationDefaults,reportTiming} from './workspace-view.mjs';
import {readFields,restoreFields} from './studio-workspace.mjs';

const short=id=>id+'-'+newId().slice(0,12);
const list=rows=>Object.fromEntries(rows.map(n=>[n.id,n.name]));
const utc=t=>new Date(t).toISOString().slice(0,-1);
const parse=field=>Date.parse(field.value+'Z');
const styleKey='orbital-field-report-styles-v1';
const personal=()=>JSON.parse(localStorage.getItem(styleKey)??'[]');
const colors=['#79dfe8','#ffc889','#afa8ff','#99eec3','#e996ae'];
// Search quantity labels and units as well as the underlying names used
// in expressions. A native, time-varying provider outranks an orbit input.
const aliases={
  altitude:'height',range:'distance separation slant',rangeRate:'radial speed relative velocity',
  velocity:'speed',magnitude:'length norm',calculate:'formula expression math custom',
  eclipse:'shadow',access:'visibility contact',sunlit:'sunlight',azimuth:'bearing'
};
function rankField(f,query){
  if(!query)return f.key.startsWith('field:')?(f.node.type==='scalar'?0:1):2;
  const n=f.node,op=operations[n.op],label=op.label.toLowerCase();
  const haystack=[f.group,n.name,n.op,n.type,f.unit,f.description,f.key,label,aliases[n.op]].join(' ').toLowerCase();
  if(!query.split(/\s+/).every(s=>haystack.includes(s)))return -1;
  if(label===query||n.op.toLowerCase()===query||n.name.toLowerCase()===query)return 0;
  // Prefer an exact synonym (speed → velocity) to a partial match
  // such as "planned slew speed" in a different group.
  if(aliases[n.op]===query)return .5;
  if(label.includes(query)||n.name.toLowerCase().includes(query))return f.property?3:1;
  return aliases[n.op]?.includes(query)?2:4;
}
export function createManager(ctx){
  const {el,btn,input,select,choose,apply,pin,pick,builder,run,mark,compute,windowFor,notice}=ctx;
  const field=(host,name,title,value,options={})=>input(host,title,name,value,'number',options);
  function dates(host,p,period){
    const start=input(host,'From · UTC','start',utc(period?.start??p.start),'datetime-local',{step:.001});
    const end=input(host,'Until · UTC','end',utc(period?.end??p.end),'datetime-local',{step:.001});
    return ()=>({start:parse(start),end:parse(end)});
  }
  function access(options={}){
    const p=ctx.project,g=ctx.graph,objects=[...g.objects.values()].filter(n=>n.record||n.point);
    const spec=readAccess(p,options.id??ctx.selected);
    const {eventStep}=calculationDefaults(p);
    const w=windowFor('access','Access');
    w.propertyId=options.id;
    w.shell.classList.toggle('wide',!!spec);
    const split=el(w.body,'div','',spec?'sd-access-layout':'');
    const host=el(split,'div');
    if(!objects.some(n=>n.record)||objects.length<2){
      el(host,'p','Insert a spacecraft and a second spacecraft or ground location to calculate access.');
      btn(host,'Insert object…',()=>{w.close();ctx.insert();},'primary');return;
    }
    const saved=g.lab.nodes.filter(n=>n.relationship);
    if(saved.length){
      const rows=select(host,'Relationship','existing',{'':'New access…',...list(saved)},spec?.id);
      rows.onchange=()=>access({id:rows.value});
    }
    const row=el(host,'div','','sd-pair');
    const owner=spec?.from??options.owner??ctx.selected;
    const a=select(row,'From','from',list(objects),owner,true);
    const preferred=spec?.to??options.partner??ctx.multiple().find(id=>id!==a.value);
    const b=select(row,'To','to',list(objects),preferred,true);
    const name=input(host,'Name','name',spec?.name??'','text',{maxLength:100});
    const settings=el(host,'div','','sd-pair');
    const mask=field(settings,'mask','Minimum elevation · °',spec?.mask??p.mask,{min:0,max:89.999});
    const range=field(settings,'range','Range limit · km (0 = off)',spec?.maxRangeKm??0,{min:0});
    const light=select(settings,'Spacecraft lighting','lighting',{any:'Any',sunlit:'Full sunlight',eclipse:'Full shadow',penumbra:'Partial shadow'},spec?.light);
    const duration=field(settings,'seconds','Minimum continuous · s',spec?.seconds??0,{min:0});
    const extra=select(host,'Intersect with','condition',{'':'No additional condition',...list([...g.objects.values()].filter(n=>isEvent(n)&&n.id!==spec?.id&&(!spec||n.owner!==spec.id)))},spec?.extra);
    const period=select(host,'Analysis period','period',{all:'Scenario',custom:'Custom UTC range'},spec?.period?'custom':'all');
    const bounds=el(host,'div','','sd-pair'),getDates=dates(bounds,p,spec?.period);
    period.onchange=()=>bounds.hidden=period.value==='all';period.onchange();
    let autoName=!spec||spec.name===[spec.from,spec.to].map(id=>g.items.get(id)?.name).join(' → ');
    name.oninput=()=>{autoName=!name.value;};
    function update(){
      const from=a.value,isGround=!!g.objects.get(from)?.point;
      for(const option of b.options){
        const disabled=option.value===from||isGround&&!!g.objects.get(option.value)?.point;
        if(option.disabled!==disabled)option.disabled=disabled;
      }
      if(!b.value||b.selectedOptions[0].disabled){
        b.value=objects.find(n=>n.id!==a.value&&n.type!==g.items.get(a.value).type)?.id??objects.find(n=>n.id!==a.value)?.id;
      }
      const pair=[a.value,b.value].map(id=>g.objects.get(id));
      mask.parentNode.hidden=!pair.some(o=>o.point);
      light.parentNode.firstChild.textContent='Lighting · '+(pair.find(o=>o.record)?.name??'Spacecraft');
      if(autoName)name.value=pair.map(n=>n.name).join(' → ').slice(0,100);
    }
    if(!spec&&!preferred)b.value='';update();
    a.onchange=b.onchange=update;
    const limits=el(host,'details');
    const limitsSummary=el(limits,'summary'),limitsBody=el(limits,'div');
    function inspectLimits(){
      const ids=[a.value,b.value],ground=ids.some(k=>g.objects.get(k)?.point);
      const stack=pathLimits(p,ids,{mask:mask.value,maxRangeKm:range.value});
      limitsSummary.textContent='Effective limits · '+(ground?stack.mask+'° floor':'Earth limb')+
        (stack.maxRangeKm?' · '+stack.maxRangeKm+' km':' · no range limit')+(stack.profiles.length?' · horizon':'');
      limitsBody.replaceChildren();
      for(const endpoint of stack.endpoints){
        const h=stack.profiles.find(v=>v.id===endpoint.id);
        el(limitsBody,'p',g.items.get(endpoint.id).name+' · '+[
          endpoint.mask&&endpoint.mask+'° '+endpoint.elevation,endpoint.maxRangeKm&&endpoint.maxRangeKm+' km '+endpoint.range,
          h&&'Station profile '+endpoint.horizon+' · '+profileText(h)
        ].filter(Boolean).join(' · ').replace(/^$/,'No endpoint limits'));
      }
      for(const issue of stack.unsupported)el(limitsBody,'p',issue);
      if(stack.local.elevation==='overridden')el(limitsBody,'p','Local '+stack.local.mask+'° overridden by the station floor.');
      if(stack.local.range==='overridden')el(limitsBody,'p','Local '+stack.local.maxRangeKm+' km overridden by the shorter endpoint limit.');
      el(limitsBody,'p','The highest mask and shortest enabled range apply. Duration is checked after intersection. Only a specified fixed lift affects the local profile.');
    }
    inspectLimits();
    host.addEventListener('change',inspectLimits);
    for(const field of [mask,range])field.addEventListener('input',inspectLimits);
    const summary=el(split,'div','','sd-summary');
    summary.hidden=!spec;
    const warning=el(summary,'p','Unsaved inputs · results below reflect the last run.','sd-warning');
    warning.hidden=true;
    let updateExport=()=>{};
    const markEdited=()=>{warning.hidden=false;updateExport();};
    host.addEventListener('input',markEdited);
    host.addEventListener('change',markEdited);
    const details=el(summary,'div');
    if(spec){
      details.textContent='Computing contacts…';
      void compute({mode:'intervals',id:spec.id,stepSeconds:eventStep,includeRun:true}).then(r=>{
        const source=r.run;
        if(!details.isConnected)return;
        details.replaceChildren();
        const spanMs=rows=>rows.reduce((s,v)=>s+v.end-v.start,0);
        const elapsed=spanMs(r.yes);
        const row=el(details,'div','','sd-actions');
        el(row,'strong',r.yes.length+(r.yes.length===1?' contact':' contacts')+' · '+(elapsed/60000).toFixed(2)+' min');
        const rows=[['Relationship','Pass','Entry UTC','Exit UTC','Duration s','Entry limit','Exit limit']];
        row.dataset.export='access';
        const metadata=()=>runExport(source,!warning.hidden?'stale':available?'current':'unavailable',
          {contacts:r.yes.length,availableMs:available});
        const file=()=>[spec.name,'contacts',metadata().run.state,source.revision].join('-');
        const exportBtn=btn(row,'Export…',()=>exportView({title:spec.name,filename:file(),rows,metadata:metadata()}));
        const csvBtn=btn(row,'CSV',async()=>{
          const {serializeExport}=await import('./studio-export.mjs');
          download(serializeExport(rows,{metadata:metadata(),includeMeta:true}),
            file().replace(/[\\/:*?"<>|]/g,'-')+'.csv','text/csv');
        });
        const compare=btn(row,'Check steps…',async()=>{
          const {openPrecision}=await import('./studio-precision.mjs');
          if(warning.hidden&&details.isConnected)openPrecision(ctx,ctx.change,{id:spec.id,eventStep,axis:'event'});
        });
        compare.title='Check event timing on the saved relationship';
        const {start,end}=spec.period??p;
        const available=r.known.reduce((s,v)=>s+Math.max(0,Math.min(end,v.end)-Math.max(start,v.start)),0);
        const caption=el(details,'p');
        updateExport=()=>{
          const dirty=!warning.hidden;
          compare.disabled=dirty;
          exportBtn.textContent=dirty?'Export last run…':'Export…';
          csvBtn.textContent=dirty?'Last run CSV':'CSV';
          caption.textContent=(dirty?'Previous run':available?'Computed':'Unavailable')+' · '+
            (g.items.get(spec.from)?.point||g.items.get(spec.to)?.point?spec.mask+'° mask · ':'')+
            'rev '+source.revision+' · Exports include source inputs and locations.';
        };
        updateExport();
        el(details,'p','Unavailable · '+((end-start-available)/60000).toFixed(2)+' min　·　Search '+eventStep+' s　·　Boundary 1 ms');
        const gates=spec.gates.map(id=>g.items.get(id));
        const trial=select(details,'Compare without…','omit',{'':'All constraints applied',
          ...Object.fromEntries(gates.slice(1).map(n=>[n.id,n.name.split(' · ').at(-1)])),
          ...(spec.seconds?{duration:'Minimum duration'}:{})});
        const diff=el(details,'p');
        let version=0;
        trial.onchange=async()=>{
          const token=++version;
          diff.textContent='';
          if(!trial.value)return;
          const scenario={...p,lab:structuredClone(g.lab)};
          const root=scenario.lab.nodes.find(n=>n.id===spec.id);
          if(trial.value==='duration')root.params.seconds=0;
          else{
            let source=gates[0].id;
            for(const n of gates.slice(1))if(n.id!==trial.value){
              const temp=makeNode(short('gate'),'and',{name:'Temporary intersection',refs:{a:source,b:n.id}});
              scenario.lab.nodes.push(temp);source=temp.id;
            }
            root.refs.source=source;
          }
          diff.textContent='Computing comparison…';
          try{
            const run=await compute({mode:'intervals',id:spec.id,stepSeconds:eventStep},scenario);
            if(version===token)diff.textContent='Trial only · '+run.yes.length+' contacts · Δ '+((spanMs(run.yes)-elapsed)/60000).toFixed(2)+' min. Saved constraints are unchanged.';
          }catch(e){if(version===token)diff.textContent=e.message;}
        };
        if(!r.yes.length){
          el(details,'p',available?'No contacts matched. Try removing a constraint above or extending the period.':'No valid positions in this period. Check the trajectory dates.');
          return;
        }
        const table=el(el(details,'div','','sd-access-list'),'table');
        const head=el(table,'tr');
        for(const k of ['Pass','Entry UTC','Exit UTC','Duration','Limits at entry / exit'])el(head,'th',k);
        const sameDay=utc(start).slice(0,10)===utc(end-1).slice(0,10);
        for(const [i,span] of r.yes.entries()){
          const tr=el(table,'tr');
          el(tr,'td',String(i+1));
          const limits=[];
          for(const edge of ['start','end']){
            const t=span[edge];
            btn(el(tr,'td'),utc(t).slice(sameDay&&t<end?11:0).replace('T',' '),()=>ctx.seek(t)).title=utc(t)+' UTC · Seek to '+(edge==='start'?'entry':'exit');
            limits.push(r.boundaries[i][edge].label);
          }
          const seconds=(span.end-span.start)/1000;
          el(tr,'td',seconds.toFixed(3)+' s');
          el(tr,'td',limits[0]===limits[1]?limits[0]:limits.join(' / '));
          rows.push([spec.name,i+1,utc(span.start)+'Z',utc(span.end)+'Z',seconds,...limits]);
        }
        let last=null;
        w.sync=time=>{
          const i=r.yes.findIndex(s=>s.start<=time&&time<s.end);
          if(i===last)return;
          if(last>=0&&last!=null)table.rows[last+1].removeAttribute('aria-current');
          if(i>=0)table.rows[i+1].setAttribute('aria-current','true');
          last=i;
        };
        w.sync(ctx.time());
      }).catch(e=>details.textContent=e.message);
    }
    const buttons=el(w.shell,'div','','sd-actions sd-access-footer');
    const accessDraft=ctx.recovery.track('access',()=> 'Access · '+name.value,host,()=>({
      options:{id:spec?.id??'',owner:a.value,partner:b.value},values:readFields(host)
    }),options.recovered);
    restoreFields(host,options.recovered?.data.values);
    if(spec&&options.recovered)markEdited();
    function save(dest){
      for(const input of host.querySelectorAll('input'))if(input.offsetWidth&&!input.reportValidity())return;
      if(spec&&warning.hidden&&dest!=='summary'){
        w.close();
        if(dest==='reports')return reports({owner:a.value,partner:b.value,domain:spec.id});
        return pin(spec.id);
      }
      const {lab,id}=defineAccess(ctx.project,{id:spec?.id,from:a.value,to:b.value,name:name.value,mask:mask.valueAsNumber,
        maxRangeKm:range.valueAsNumber,seconds:duration.valueAsNumber,light:light.value,extra:extra.value,
        period:period.value==='custom'?getDates():null});
      apply(lab,id);
      accessDraft.clear();
      if(dest==='reports'){w.close();return reports({owner:a.value,partner:b.value,domain:id});}
      pin(id);
      if(dest==='summary')access({id});else w.close();
    }
    btn(buttons,'Compute & pin',()=>save('summary'),'primary');
    btn(buttons,'Reports & Graphs…',()=>save('reports'));
    if(spec){
      btn(buttons,'Show on timeline',()=>save('timeline'));
      btn(buttons,'Dependencies',()=>{w.close();ctx.diagram(spec.id);});
    }
  }

  function reports(options={}){
    let g=ctx.graph;
    const p=ctx.project,source=g.items.get(options.reportId);
    const report=source?.channels?source:null;
    const work=options.workbench;
    const w=windowFor(work?'workbench':'reports',work?'Analysis Workbench':'Reports & Graphs','wide');
    const host=w.body;
    w.shell.classList.add('sd-report-pane');
    const navigation=el(host,'nav','','sr-nav');
    navigation.setAttribute('aria-label','Report sections');
    function jump(target,focus){
      const top=target.getBoundingClientRect().top-host.getBoundingClientRect().top;
      host.scrollTop+=top-navigation.offsetHeight-10;
      focus?.focus({preventScroll:true});
    }
    const objects=[...g.objects.values()].filter(n=>!n.op);
    const choices=objects.filter(n=>n.record||n.point).concat(objects.filter(n=>n.type==='body'));
    const related=readAccess(p,report?.selection?.intervalId??options.domain??ctx.selected);
    const native=id=>id&&g.objects.has(id)&&!g.objects.get(id).op;
    const context=[...g.walk(report?.id??ctx.selected)].filter(native);
    const initial=options.owner??related?.from??context[0]??ctx.selected;
    const other=options.partner??related?.to??context[1]??ctx.multiple().find(id=>id!==initial&&native(id));
    const pair=el(host,'div','','sd-pair');
    const owner=select(pair,'Object','owner',list(choices),initial,true);
    const partner=select(pair,'Relative to','partner',{'':'Choose second object…',...list(choices)},other??'',true);
    function endpoints(){
      const id=owner.value;
      for(const opt of partner.options){
        const disabled=opt.value===id;
        if(opt.disabled!==disabled)opt.disabled=disabled;
      }
      if(owner.value===partner.value)partner.value='';
    }
    endpoints();
    let tab='All',selectedKey=options.field??(report?'component:'+report.channels[0]:g.objects.get(ctx.selected)?.op?'component:'+ctx.selected:null);
    let previewSeq=0,fields=[],chosen=(report?.channels??options.channels??[]).map(id=>({key:'component:'+id,node:g.objects.get(id),unit:g.unit(id)}));
    const chart=structuredClone(report?.chart??{}),formats=new Map(chosen.map(f=>[f.key,chart.columns?.[f.node.id]??{}]));
    let xKey=chart.x?'component:'+chart.x:'';
    const families=el(host,'nav','','sd-families');
    for(const family of ['All','Vector Geometry','Time','Calculation','Spatial Analysis','My tools']){
      const b=btn(families,family,()=>{tab=family;category.value='';refresh();});
      b.dataset.tab=family;
    }
    const grid=el(host,'div','','sd-browser');
    const left=el(grid,'div'),right=el(grid,'div');
    const search=el(left,'input');search.type='search';search.placeholder='Search fields and components…';search.setAttribute('aria-label','Search fields');
    const filters=el(left,'div','','sr-filter');
    const category=el(filters,'select');category.setAttribute('aria-label','Field group');
    const resultCount=el(filters,'output');resultCount.setAttribute('aria-live','polite');
    category.onchange=()=>{selectedKey=null;refresh();};
    const tree=el(left,'div','','sd-fields');
    tree.setAttribute('aria-label','Available fields');
    const info=el(right,'div','','sd-info');
    const actions=el(right,'div','','sd-actions');
    const output=el(host,'div','','sd-output');
    const drafts=new Map(),filtersById=new Map();
    let checkpoint;
    let updateActive;
    btn(navigation,'Fields',()=>jump(pair,search));
    const toColumns=btn(navigation,'Columns',()=>{output.hidden=false;jump(output,name);});
    btn(navigation,'Timing',()=>{output.hidden=false;advanced.open=true;jump(timing,domain);});
    btn(navigation,'Display',()=>{output.hidden=false;advanced.open=true;jump(display,mode);});
    const compose=btn(navigation,'ƒx Formula',()=>openFormula(),'sr-compose');
    compose.title='Build a custom scalar from report columns or any available quantity';
    const newButton=btn(families,'＋ New…',()=>{w.close();builder({subject:owner.value});},'primary');
    newButton.title='Create a new calculation';
    if(work){
      output.hidden=true;
      w.shell.classList.add('sd-workbench');
    }
    const columnKey=f=>f.seriesId??=short('column');
    const columnName=f=>formats.get(f.key)?.label||f.caption||f.node.name;
    function openFormula(){
      // Formula variables a…p are independent of the report width. All
      // scalar columns stay available in the per-variable input pickers.
      const refs={},scalars=chosen.filter(f=>f.node.type==='scalar');
      // For a whole constellation start with a pair. + Input can bind
      // additional fields without eagerly building 16 full selectors.
      const scalar=scalars.length>16?scalars.slice(0,2):scalars;
      for(const [i,column] of scalar.entries())refs['abcdefghijklmnop'[i]]=columnKey(column);
      const key='configure:calculate';
      const prior=drafts.get(key);
      drafts.set(key,{count:scalar.length||1,refs,params:prior?.params??{formula:'a',unitPolicy:'checked',unit:''}});
      search.value='';category.value='';tab='Calculation';selectedKey=key;
      refresh();
      jump(grid,info.querySelector(scalar.length?'[name=set-formula]':'[name=bind-a]'));
      if(scalar.length)info.querySelector('[name=set-formula]')?.select();
    }
    function setBinding(f,lab,index){
      const match=f.node.id?(index?index.byId.get(f.node.id):lab.nodes.find(n=>n.id===f.node.id)):existingProvider(lab,f.node,index);
      if(match)return match.id;
      if(f.node.id)throw new Error('This source changed. Reopen the manager.');
      return materialize(lab,f,g,index);
    }
    function browse(f){
      const lab=structuredClone(ctx.project.lab),id=setBinding(f,lab);
      if(!ctx.graph.objects.has(id))apply(lab,id);
      return id;
    }
    function fieldKey(f){
      if(f.node.id)return 'component:'+f.node.id;
      return f.bindingKey??f.key+'@'+JSON.stringify(f.node.refs);
    }
    function alreadyAdded(f){
      return chosen.find(c=>c.key===fieldKey(f)||f.node.id&&
        (c.node.id===f.node.id||!c.node.id&&existingProvider(g.lab,c.node)?.id===f.node.id));
    }
    function add(f,asX=false,batch){
      output.hidden=false;
      // Menu keys identify operations. Column identities include their bound objects.
      if(f.configure)return show(f);
      const previous=batch?batch.get(fieldKey(f)):alreadyAdded(f);
      if(!f.node.id&&f.bindingKey)f={...f,key:f.bindingKey};
      else if(!f.node.id){
        const labels=Object.values(f.node.refs).map(k=>g.items.get(k).name);
        f={...f,key:f.key+'@'+JSON.stringify(f.node.refs),caption:f.property?f.node.name:f.node.name+' · '+labels.join(' → ')};
      }else f={...f,key:'component:'+f.node.id};
      if(!previous){chosen.push(f);batch?.set(f.key,f);}
      if(asX)xKey=(previous??f).key;
      if(!batch)drawColumns(previous?chosen.indexOf(previous):chosen.length-1);
    }
    function configure(f){
      const spec=operations[f.node.op],choices=new Map(chosen.map(c=>[columnKey(c),c]));
      for(const entry of providerInputs(g,fields))choices.set(...entry);
      const draft=drafts.get(f.key)??{refs:{},params:{...f.node.params},count:1};
      if(!drafts.has(f.key)&&spec.dynamicInputs)Object.assign(draft.params,{formula:'a',unitPolicy:'checked'});
      drafts.set(f.key,draft);
      el(info,'h3',f.node.name);
      el(info,'p',f.description,'sd-source');
      const form=el(info,'div','','sd-pair');
      const slots=spec.dynamicInputs?Array.from('abcdefghijklmnop'.slice(0,draft.count),key=>({key,label:'Input '+key,types:['scalar']})):spec.slots;
      const controls=new Map();
      for(const slot of slots){
        const options={'':'Choose '+slot.types.join(' or ')+'…'};
        for(const [key,choice] of choices)if(slot.types.includes(choice.node.type)&&(!slot.sourceOp||choice.node.op===slot.sourceOp)&&
          (!slot.installed||choice.node.antenna?.installation)){
          const label=key===choice.seriesId?'Column · '+columnName(choice):choice.node.name;
          options[key]=label+(choice.unit&&!label.endsWith(' · '+choice.unit)?' · '+choice.unit:'');
        }
        const preferred=draft.refs[slot.key]??(Object.hasOwn(options,owner.value)?owner.value:'');
        const c=select(form,slot.label,'bind-'+slot.key,options,preferred,chosen.length>16);
        c.onchange=preview;controls.set(slot.key,c);
        if(c.options.length===1)c.options[0].textContent='No '+slot.types.join(' or ')+' yet';
      }
      if(spec.dynamicInputs){
        form.classList.add('sr-formula');
        const row=el(form,'div','','sd-actions');
        btn(row,'+ Input',()=>{draft.count++;show(f);}).disabled=draft.count>=16;
        btn(row,'− Input',()=>{draft.count--;show(f);}).disabled=draft.count<=1;
      }
      const settings=new Map();
      for(const s of spec.params){
        if(f.node.op==='rfCarrierValue'&&s.key==='carrier'){
          const rate=controls.get('rate');
          const c=select(form,s.label,'set-carrier',{'':'Choose signal…'},'');
          const load=value=>{
            const rows=Object.entries(carrierOptions(choices.get(rate.value)?.node,g.objects));
            c.replaceChildren(new Option(rows.length?'Choose signal…':'No unique signals on this path',''));
            for(const [key,title] of rows)c.add(new Option(title,key));
            if(rows.some(([key])=>key===value))c.value=value;
          };
          load(draft.params.carrier);
          rate.onchange=()=>{load('');preview();};
          c.onchange=preview;settings.set(s.key,c);continue;
        }
        const c=s.options?select(form,s.label,'set-'+s.key,s.options,draft.params[s.key]):
          input(form,s.label,'set-'+s.key,draft.params[s.key],s.type,{required:false,min:s.min??'',max:s.max??''});
        c.oninput=preview;settings.set(s.key,c);
        if(s.key==='formula'){
          c.autocomplete='off';c.spellcheck=false;
          c.parentElement.classList.add('sr-expression');
        }
      }
      const result=el(info,'div');
      result.setAttribute('aria-live','polite');
      function preview(){
        previewSeq++;w.sync=null;
        actions.replaceChildren();result.replaceChildren();
        for(const [k,c] of controls)draft.refs[k]=c.value;
        for(const [k,c] of settings)draft.params[k]=c.type==='number'?c.valueAsNumber:c.value;
        try{
          const bindings=Object.fromEntries(slots.map(s=>[s.key,choices.get(draft.refs[s.key])]));
          const field=configureProvider(g,f,bindings,draft.params);
          present(field,result);
        }catch(error){
          el(result,'p',error.message);
          btn(actions,'Open in builder…',()=>{w.close();builder({subject:owner.value,op:f.node.op});});
        }
      }
      preview();
    }
    function show(f){
      selectedKey=f.key;
      updateActive=null;
      for(const b of tree.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.field===f.key));
      info.replaceChildren();actions.replaceChildren();info.scrollTop=0;
      if(f.configure)return configure(f);
      present(f,info);
    }
    function present(f,info){
      const seq=++previewSeq;
      const n=f.node;
      el(info,'small',n.type+'　/　'+(f.unit||'unitless'),'st-type');
      if(!f.configured)el(info,'h3',n.name);
      const live=el(info,'output','Sampling…','sd-sample');
      if(!f.configured)el(info,'p',f.description);
      const refs=Object.entries(n.refs??{}).map(([k,v])=>k+' · '+(g.items.get(v)??f.pending?.find(p=>p.id===v))?.name);
      const params=operations[n.op]?.params.filter(s=>s.key!=='csv').map(s=>s.label+' · '+(n.params[s.key]??s.default))??[];
      const values=el(info,'div','','sd-source');
      if(!f.configured)for(const row of [...refs,...params])el(values,'div',row);
      if(n.id||f.property)el(values,'div','Used by · '+(providerUsers(g,f,ctx.project.workspace).join(', ')||'None'));
      if(!n.id&&['Geometry','Vectors','Lighting','Earth orientation'].includes(operations[n.op].group)){
        el(values,'div','UTC · '+(n.params.frame??(n.op.startsWith('eop')?'Earth fixed · EOP':n.type==='vector'?'TEME · geocentric':'WGS84 / TEME')));
      }
      const lab=structuredClone(ctx.project.lab),id=setBinding(f,lab);
      let pending=false,last=-Infinity,previous,tracing=false;
      const gap=el(info,'div','','sd-source');
      const sampleGraph=g;
      w.sync=time=>{
        if(!live.isConnected||seq!==previewSeq)return;
        if(g!==ctx.graph){
          g=ctx.graph;
          const candidates=[...g.objects.values()].filter(isEvent);
          for(const control of [domain,groupId]){
            const selected=control.value;
            control.options.length=1;
            for(const n of candidates)control.add(new Option(n.name,n.id));
            if(control===domain)for(const [key,f] of filtersById)domain.add(new Option(f.caption||f.node.name,key));
            if(selected&&(g.objects.has(selected)||control===domain&&filtersById.has(selected)))control.value=selected;
          }
          refresh();return;
        }
        const now=performance.now();
        if(pending||previous===time||now-last<240)return;
        pending=true;last=now;previous=time;
        compute({mode:'at',id,time},{...ctx.project,lab}).then(async r=>{
          if(seq!==previewSeq||sampleGraph!==ctx.graph)return;
          live.textContent=(r.value==null?'Unavailable':Array.isArray(r.value)?r.value.map(v=>+v.toPrecision(6)).join('  '):typeof r.value==='boolean'?r.value?'True':'False':String(+r.value.toPrecision(9)))+
            ' '+f.unit+' · '+utc(time).slice(11,19)+' UTC';
          if(r.value!=null){tracing=false;gap.textContent='';return;}
          if(tracing)return;
          tracing=true;
          const {rows}=await compute({mode:'explain',id,time},{...ctx.project,lab});
          const missing=rows.filter(row=>row.value===null).sort((a,b)=>b.depth-a.depth)[0];
          const reason=missing?.details?.find(d=>d.value==null)?.label;
          gap.textContent=(missing?.name??n.name)+' · '+(reason??'Check the source time span, sample gaps and valid inputs.');
        }).catch(e=>live.textContent=e.message).finally(()=>pending=false);
      };
      w.sync(ctx.time());
      const addButton=btn(actions,'+ Column',()=>add(f),'primary');
      addButton.dataset.add='true';
      updateActive=()=>{
        addButton.disabled=!!alreadyAdded(f);
        addButton.title=addButton.disabled?'Already included in this report':'Append the selected quantity to this report';
      };
      updateActive();
      const peers=ctx.multiple().filter(id=>g.items.get(id)?.type===g.items.get(owner.value)?.type);
      if(peers.length>1&&!f.configured&&!f.key.startsWith('component:'))btn(actions,'Compare '+peers.length,()=>{
        const options={only:f.key,components:false,index:providerIndex(g.lab)};
        const columns=peers.map(id=>fieldsFor(g,id,partner.value,options).find(k=>k.key===f.key));
        if(columns.some(x=>!x))throw new Error('This field needs a compatible partner for every selected object.');
        const batch=new Map(chosen.map(c=>[c.key,c]));
        for(const c of chosen){
          const match=!c.node.id&&existingProvider(g.lab,c.node,options.index);
          if(match)batch.set('component:'+match.id,c);
        }
        for(const c of columns)add(c,false,batch);
        overlay.value=chosen.length>32?'lanes':'overlay';drawColumns(0);
      });
      if(n.type==='scalar')btn(actions,'Set X',()=>add(f,true));
      else if(n.type==='vector'){
        const template=fields.find(item=>item.key==='configure:magnitude');
        if(template){
          const magnitude=configureProvider(g,template,{vector:f});
          if(n.op==='velocity')magnitude.caption='Inertial speed · '+g.items.get(n.refs.object)?.name;
          const label=n.op==='velocity'?'+ Speed':'+ Magnitude';
          const button=btn(actions,label,()=>{add(magnitude);button.disabled=true;});
          button.title='Use this vector’s length as a scalar report column';
          button.disabled=!!alreadyAdded(magnitude);
        }
      }else if(isEvent(n)){
        btn(actions,'Filter time',()=>{
          const key=n.id||'draft:'+fieldKey(f);
          if(!n.id&&!filtersById.has(key)){
            filtersById.set(key,f);
            domain.add(new Option(f.caption||n.name,key));
          }
          domain.value=key;checkpoint?.touch();
          output.hidden=false;jump(timing,domain);
        }).title='Run only during this condition or interval';
      }
      btn(actions,'Quick plot',()=>generate('plot',[f]));
      btn(actions,'Quick report',()=>generate('table',[f]));
      if(f.property?.force)btn(actions,'Force inputs…',()=>ctx.properties(f.property.node,'Force inputs'));
      if(f.configured&&(!n.id||n.provider))btn(actions,'Save calculation',()=>{
        const lab=structuredClone(ctx.project.lab),id=setBinding(f,lab);
        delete lab.nodes.find(n=>n.id===id).provider;
        apply(lab,id);w.close();
      });
      if((n.type==='scalar'||isEvent(n))&&g.lab.groups.length){
        const row=el(info,'div','','sd-actions');
        const group=select(row,'Apply to group','group-source',list(g.lab.groups));
        btn(row,'Reduce…',()=>{
          const id=browse(f);
          pick(id);w.close();spatialEditor(ctx,null,null,ctx.graph.items.get(group.value));
        });
      }
      if(isEvent(n))btn(actions,'Pin interval',()=>{
        const id=browse(f);pin(id);
        notice('Pinned to timeline · '+ctx.graph.items.get(id).name);
      });
      btn(actions,'Use as input',()=>{const id=browse(f);w.close();builder({subject:id});});
      btn(actions,'Edit…',()=>{const id=browse(f);w.close();if(n.relationship)access({id});else if(n.live||n.chain||n.device||n.op==='rfAntenna'||n.op==='downlinkRate'||n.op==='downlinkValue')ctx.properties(id);else builder({edit:id});});
      if(n.id){
        btn(actions,'Inspect',()=>pick(n.id));
        btn(actions,'Dependencies',()=>ctx.diagram(n.id));
        btn(actions,'Duplicate…',()=>{pick(n.id);return ctx.command('duplicate');});
      }
      if(n.type==='vector')btn(actions,'View in 3D',()=>{const id=browse(f);return run({id});});
      if(n.type==='scalar'||isEvent(n))btn(actions,'Map…',()=>{const id=browse(f);w.close();builder({subject:id,view:'map'});});
      if(work)btn(actions,'Study…',()=>{pick(browse(f));w.close();return ctx.trade();});
    }
    function refresh(){
      for(const b of families.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
      tree.replaceChildren();info.replaceChildren();actions.replaceChildren();
      updateActive=null;previewSeq++;w.sync=null;
      const q=search.value.trim().toLowerCase();
      filters.hidden=tab==='My tools'||tab==='Spatial Analysis';
      if(tab==='My tools'){
        for(const tool of readTools().filter(t=>t.name.toLowerCase().includes(q))){
          btn(tree,tool.name,()=>{w.close();builder({library:true});},'wide');
        }
        el(info,'p','Saved tools create independent copies with new inputs. Selecting an existing scenario component keeps its reference linked.');
        btn(actions,'Manage tools…',()=>{w.close();builder({library:true});});
        return;
      }
      fields=fieldsFor(g,owner.value,partner.value,{configurable:true});
      if(tab==='Spatial Analysis')coverageFields(ctx,tree,info,actions,q);
      const family=fields.filter(({node:n})=>tab==='All'||(tab==='Time'?isEvent(n):
        tab==='Vector Geometry'?n.type==='vector'||['Geometry','Earth orientation'].includes(operations[n.op].group):
        tab==='Spatial Analysis'?n.type==='scalar'||isEvent(n):n.type==='scalar'));
      const group=category.value;
      const available=[...new Set(family.map(f=>f.group))].sort();
      category.replaceChildren(new Option('All groups',''),...available.map(item=>new Option(item,item)));
      if(!filters.hidden&&available.includes(group))category.value=group;
      const included=family.filter(f=>!category.value||f.group===category.value);
      const filtered=included.map(f=>({f,rank:rankField(f,q)})).filter(item=>item.rank>=0)
        .sort((a,b)=>a.rank-b.rank).map(item=>item.f);
      resultCount.textContent=filtered.length+(filtered.length===1?' field':' fields');
      if(!partner.value&&(!q||!filtered.length)&&!category.value&&tab!=='Spatial Analysis'){
        const hint=btn(tree,'Choose a partner for relative fields…',()=>{jump(pair,partner);});
        hint.className='sd-partner';
      }
      const groups=new Map();
      for(const f of filtered){
        if(!groups.has(f.group))groups.set(f.group,[]);
        groups.get(f.group).push(f);
      }
      for(const [group,rows] of groups){
        el(tree,'small',group,'st-type');
        for(const f of rows){
          const b=btn(tree,f.node.name,()=>show(f));b.dataset.field=f.key;
          if(!f.configure)b.ondblclick=()=>add(f);
          if(f.unit&&!f.node.name.endsWith(' · '+f.unit))el(b,'small',f.unit);
        }
      }
      if(!filtered.length){
        el(info,'p','No matching fields. Try a second object or a different family.');
        btn(actions,'Reset filters',()=>{category.value=search.value='';tab='All';refresh();search.focus();});
      }
      else{
        const active=filtered.find(f=>f.key===selectedKey||f.node.id&&'component:'+f.node.id===selectedKey)??filtered[0];
        show(active);
        revealField();
      }
    }
    // Scroll only the field list, not the whole pane or the page behind it.
    function revealField(){
      const b=tree.querySelector('[aria-pressed=true]');
      if(!b)return;
      const box=b.getBoundingClientRect(),view=tree.getBoundingClientRect();
      if(box.top<view.top||box.bottom>view.bottom)tree.scrollTop+=box.top-view.top-22;
    }
    search.oninput=()=>{selectedKey=null;tree.scrollTop=0;refresh();};
    search.title='↑ ↓ to browse · Enter to add the highlighted field';
    search.onkeydown=event=>{
      if(event.isComposing||event.altKey||event.ctrlKey||event.metaKey)return;
      const buttons=[...tree.querySelectorAll('[data-field]')];
      if(!buttons.length)return;
      const index=buttons.findIndex(b=>b.getAttribute('aria-pressed')==='true');
      if(['ArrowUp','ArrowDown'].includes(event.key)){
        event.preventDefault();
        const next=Math.max(0,Math.min(buttons.length-1,index+(event.key==='ArrowDown'?1:-1)));
        buttons[next].click();revealField();
      }else if(event.key==='Enter'&&index>=0){
        event.preventDefault();
        const add=actions.querySelector('[data-add]');
        if(add)add.click();else info.querySelector('input,select')?.focus();
      }
    };
    owner.onchange=partner.onchange=()=>{
      drafts.clear();
      endpoints();
      if(chosen.some(c=>!c.node.id))notice('Existing columns keep their original inputs. Add a field to compare the selected objects.');
      refresh();
    };
    const name=input(output,'Report name','title',report?.name??options.title??'','text',{required:false,maxLength:100,placeholder:'Use selected quantity'});
    const blank=el(output,'p','Add a column from Fields or combine quantities with Formula. Quick plot and Quick report use only the highlighted field.','sr-empty');
    const columnPages=el(output,'div');
    const pageSize=48;
    let firstColumn=0;
    const columnHead=el(output,'div','','sr-head');
    for(const label of ['Axis','Column label','Units','Digits','Color','Order',''])el(columnHead,'small',label);
    const columns=el(output,'div','','sd-columns');
    const styleBox=el(output,'details','','st-format');
    el(styleBox,'summary','Curve styles, precision and pane limits');
    const stylePick=select(styleBox,'Series','styleSeries',{},null);
    const styleFields=el(styleBox,'div','','sd-pair');
    el(styleBox,'p','The number beside each unit sets significant digits or decimal places. Pane limits override the report range for a separate Y axis. Data and export precision stay independent.','sd-source');
    let selectedStyle;
    function formatSeries(){
      const f=chosen[+stylePick.value];
      styleFields.replaceChildren();
      if(!f)return;
      selectedStyle=f.key;
      const spec=formats.get(f.key),x=f.key===xKey;
      const notation=select(styleFields,'Number format','notation',{significant:'Significant digits',fixed:'Fixed decimals',scientific:'Scientific'},spec.notation);
      const digits=columns.children[+stylePick.value-firstColumn].querySelector('input[type=number]');
      notation.onchange=()=>{
        spec.notation=notation.value;
        digits.min=notation.value==='significant'?1:0;
        digits.title=notation.value==='significant'?'Significant digits':'Decimal places';
        if(digits.valueAsNumber<+digits.min){digits.value=digits.min;digits.oninput();}
      };
      const stroke=select(styleFields,'Curve','stroke',{auto:'Use chart default',line:'Line',dash:'Dashed',step:'Hold previous sample',points:'Points',both:'Line and points'},spec.stroke);
      stroke.onchange=()=>spec.stroke=stroke.value;
      const weight=field(styleFields,'weight','Stroke width · px',spec.weight??1.5,{min:.5,max:6});
      weight.oninput=()=>spec.weight=weight.valueAsNumber;
      const low=field(styleFields,'paneMin','Y lower · '+(spec.unit||f.unit||'unitless'),spec.scale?.[0]??'',{required:false});
      const high=field(styleFields,'paneMax','Y upper · '+(spec.unit||f.unit||'unitless'),spec.scale?.[1]??'',{required:false});
      low.oninput=high.oninput=()=>{
        if(!low.value&&!high.value)delete spec.scale;
        else spec.scale=[low.valueAsNumber,high.valueAsNumber];
      };
      for(const ctrl of [stroke,weight,low,high])ctrl.parentElement.hidden=x;
      if(!x)btn(styleFields,'Automatic limits',()=>{low.value=high.value='';low.oninput();});
    }
    stylePick.onchange=()=>{
      const i=+stylePick.value;
      if(i<firstColumn||i>=firstColumn+pageSize){
        selectedStyle=chosen[i]?.key;drawColumns(i,false);
      }else formatSeries();
    };
    const axisHelp=el(output,'p','','sd-source');
    axisHelp.id=w.id+'-axis-help';axisHelp.setAttribute('role','status');
    function drawColumns(target=firstColumn,changed=true){
      if(changed)checkpoint?.touch();
      firstColumn=Math.floor(Math.max(0,Math.min(target,chosen.length-1))/pageSize)*pageSize;
      reportPager(columnPages,'report columns',chosen.length,pageSize,firstColumn,offset=>drawColumns(offset,false));
      columns.replaceChildren();
      blank.hidden=!!chosen.length;
      columnHead.hidden=!chosen.length;
      updateActive?.();
      toColumns.textContent='Columns · '+chosen.length;
      toColumns.title=chosen.length>pageSize?'Browse all '+chosen.length+' columns by range':
        chosen.length?chosen.map(columnName).join('\n'):'Build a report from one or more fields';
      for(const button of [graphButton,tableButton,passButton]){
        button.disabled=!chosen.length;
        button.title=chosen.length?'Generate from the selected columns':'Add at least one report column first';
      }
      styleBox.hidden=!chosen.length;
      const choices=changed?document.createDocumentFragment():null;
      const stop=changed?chosen.length:Math.min(chosen.length,firstColumn+pageSize);
      for(let i=changed?0:firstColumn;i<stop;i++){
        const f=chosen[i];
        const format=formats.get(f.key)??{};formats.set(f.key,format);
        const dimension={km:'distance','°':'angle','km/s':'speed'}[f.unit];
        if(!format.unit&&dimension&&p.workspace.units)format.unit=p.workspace.units[dimension];
        format.color??=colors[i%colors.length];
        const choice=changed?new Option(columnName(f),String(i)):stylePick.options[i];
        choices?.append(choice);
        if(i<firstColumn||i>=firstColumn+pageSize)continue;
        const row=el(columns,'div','','sd-column');
        const x=btn(row,f.key===xKey?'X':'Y',()=>{xKey=f.key===xKey?'':f.key;drawColumns();});
        x.disabled=f.node.type!=='scalar';x.title=x.disabled?'The horizontal axis needs a scalar.':'Toggle horizontal axis. With all Y fields the X axis is UTC.';
        x.setAttribute('aria-describedby',axisHelp.id);
        x.setAttribute('aria-pressed',String(xKey===f.key));
        const title=el(row,'input');title.setAttribute('aria-label','Column name');title.value=format.label??f.caption??f.node.name;
        title.title=Object.values(f.node.refs).map(id=>(g.items.get(id)??f.pending?.find(p=>p.id===id))?.name).join(' → ');
        title.maxLength=100;
        title.oninput=()=>{format.label=title.value;choice.textContent=title.value||f.node.name;};
        const unit=el(row,'select');unit.setAttribute('aria-label','Display units');
        for(const u of Object.keys(conversions[f.unit]??{[f.unit]:1}))unit.add(new Option(u||'—',u));
        unit.value=format.unit??f.unit;
        if(unit.selectedIndex<0){unit.value=f.unit;delete format.unit;}
        unit.onchange=()=>{format.unit=unit.value;delete format.scale;chartGuidance();if(f.key===selectedStyle)formatSeries();};
        const precise=['fixed','scientific'].includes(format.notation);
        const digits=el(row,'input');Object.assign(digits,{type:'number',value:format.digits??7,min:precise?0:1,max:15,title:precise?'Decimal places':'Significant digits'});
        digits.setAttribute('aria-label','Display precision');
        digits.oninput=()=>format.digits=digits.valueAsNumber;
        const color=el(row,'input');color.type='color';color.title='Line color';color.value=format.color??colors[i%colors.length];color.oninput=()=>format.color=color.value;
        color.setAttribute('aria-label','Line color');format.color=color.value;
        const order=el(row,'div','','sr-order');
        for(const [text,dir,label] of [['↑',-1,'Move up'],['↓',1,'Move down']]){
          const move=btn(order,text,()=>{
            chosen.splice(i+dir,0,...chosen.splice(i,1));drawColumns(i+dir);
            columns.children[i+dir-firstColumn].querySelector('.sr-order button:not(:disabled)')?.focus();
          });
          move.disabled=i+dir<0||i+dir>=chosen.length;
          move.title=label;move.setAttribute('aria-label',label+' · '+title.value);
        }
        const remove=btn(row,'×',()=>{chosen.splice(i,1);if(f.key===xKey)xKey='';drawColumns();refresh();});
        remove.title='Remove column';remove.setAttribute('aria-label','Remove column · '+title.value);
      }
      if(choices)stylePick.replaceChildren(choices);
      const prior=chosen.findIndex(f=>f.key===selectedStyle);
      stylePick.selectedIndex=prior>=firstColumn&&prior<firstColumn+pageSize?prior:firstColumn;
      formatSeries();
      const restricted=chosen.some(f=>f.node.type!=='scalar');
      axisHelp.hidden=!chosen.length;
      axisHelp.textContent=xKey?(chosen.length===1?'Add a Y column or click X to restore UTC.':'X uses '+columnName(chosen.find(f=>f.key===xKey))+'. Click X to restore UTC.'):
        'X uses UTC. '+(restricted?'Only scalars can replace time.':'Select a Y button to use that column as X.');
      chartGuidance();estimate();
    }
    const selection=report?.selection??{instants:options.instants},priorDomain=selection.intervalId??options.domain??related?.id??'';
    const timing=el(output,'div','','sd-timing');
    const domain=select(timing,'Time selection','intervalId',{'':'Full period',...list([...g.objects.values()].filter(isEvent))},priorDomain);
    const initialTiming=reportTiming(p,report,!!priorDomain);
    const step=field(timing,'cadence','Sample · s',options.stepSeconds??initialTiming.stepSeconds,{min:.1,max:86400});
    const searchStep=field(timing,'eventStep','Event search · s',initialTiming.eventStep,{min:.1,max:86400});
    const estimateLabel=el(output,'p','','sd-source');
    function matrixSize(columns){
      const {start,end}=period.value==='custom'?getDates():p;
      const span=end-start;
      const count=Math.ceil(span/Math.round(step.valueAsNumber*1000))+1;
      const budget=reportBudget(columns.length,columns.filter(f=>f.node.type==='vector').length);
      const regular=method.value==='regular'&&!domain.value;
      return {budget,span,count,regular,over:regular&&Number.isFinite(count)&&count>budget.maxRows};
    }
    function estimate(){
      const {budget,span,count,regular,over}=matrixSize(chosen);
      estimateLabel.hidden=!chosen.length||!Number.isFinite(count)||count<1||!over&&chosen.length<pageSize&&budget.bytesPerRow*count<1048576;
      estimateLabel.textContent=over?'~'+(budget.bytesPerRow*count/1048576).toFixed(1)+' MiB · Choose streaming or a full run when you generate this report.':regular?
        chosen.length+' channels × '+count.toLocaleString()+' samples · ~'+(budget.bytesPerRow*count/1048576).toFixed(1)+' MiB for report data':
        chosen.length+' channels · '+budget.bytesPerRow.toLocaleString()+' bytes per timestamp estimated after filtering';
      estimateLabel.classList.toggle('sd-warning',over);
    }
    output.addEventListener('input',event=>{
      if(['start','end','period','cadence','intervalId','method'].includes(event.target.name))estimate();
    });
    searchStep.title='Search for transitions at this spacing. Shorter events can be missed. Table samples are independent.';
    const advanced=el(output,'details');el(advanced,'summary','Period, sampling and chart options');
    btn(advanced,'Use scenario timing',()=>{
      const defaults=calculationDefaults(ctx.project);
      step.value=defaults.stepSeconds;searchStep.value=defaults.eventStep;estimate();
    }).title='Copy the report and event steps from Scenario properties → Calculation defaults';
    const settings=el(advanced,'div','','sd-pair');
    const period=select(settings,'Period','period',{all:'Scenario',custom:'UTC subrange'},selection.start!=null?'custom':'all');
    const method=select(settings,'Sample at','method',{regular:'Regular step and boundaries',entry:'Entry times',exit:'Exit times',both:'Entries and exits',explicit:'Explicit times',
      dataset:'Time series instants',peaks:'Refined local extrema'},selection.instants?'explicit':selection.timeId?'dataset':selection.extrema?'peaks':selection.edges);
    const groupId=select(settings,'Group by interval entries','groupId',{'':'No additional groups',...list([...g.objects.values()].filter(isEvent))},selection.groupId);
    const timeId=select(settings,'Use timestamps from','timeId',list(g.lab.nodes.filter(n=>n.op==='measurements')),selection.timeId);
    const peakId=select(settings,'Find extrema of','peakId',list([...g.objects.values()].filter(n=>n.type==='scalar')),selection.peakId);
    const extrema=select(settings,'Extrema','extrema',{max:'Maxima',min:'Minima',both:'Both'},selection.extrema);
    const samplingHelp=el(advanced,'p','','sd-source');
    samplingHelp.id=w.id+'-sampling-help';samplingHelp.setAttribute('role','status');
    for(const control of [method,timeId,peakId,groupId])control.setAttribute('aria-describedby',samplingHelp.id);
    const bounds=el(advanced,'div','','sd-pair'),getDates=dates(bounds,p,selection);
    period.onchange=()=>bounds.hidden=period.value==='all';period.onchange();
    const times=el(advanced,'textarea');times.placeholder='UTC instants, one ISO timestamp per line';times.value=selection.instants?.map(utc).join('\n')??'';
    method.onchange=()=>{
      times.hidden=method.value!=='explicit';
      timeId.parentNode.hidden=method.value!=='dataset';
      peakId.parentNode.hidden=extrema.parentNode.hidden=method.value!=='peaks';
      samplingHelp.textContent=method.value==='dataset'?(timeId.value?
        'Only imported time series supply original timestamps.':'Import a time series first, or choose Explicit times.'):
        method.value==='peaks'?(peakId.value?'Extrema require a scalar. Reduce the sample step to resolve narrow peaks.':
          'Create a scalar in Workbench first, such as a vector magnitude.'):
        'Time filters and groups use conditions or intervals. Event boundaries refine to 1 ms. Short events between search steps can be missed.';
    };method.onchange();
    const display=el(advanced,'div','','sd-pair');
    const overlay=select(display,'Y axes','axes',{lanes:'Separate panes',overlay:'Overlay matching units'},chart.overlay?'overlay':'lanes');
    const byPass=select(display,'Color by','group',{channel:'Series',pass:'Pass'},chart.byPass?'pass':'channel');
    const min=field(display,'min','Y lower · auto if blank',chart.limits?.[0]??'',{required:false});
    const max=field(display,'max','Y upper · auto if blank',chart.limits?.[1]??'',{required:false});
    const threshold=field(display,'threshold','Reference line',chart.threshold??'',{required:false});
    const mode=select(display,'Display','display',{auto:'Auto · event bars or lines',line:'Lines',points:'Points',live:'Live values',strip:'Scrolling strip',polar:'Polar · X is direction',bars:'Event bars'},chart.display);
    const width=field(display,'width','Strip duration · s',chart.width??600,{min:1,max:31536000});
    const fit=select(display,'Y autoscale','fitVisible',{all:'All samples',visible:'Visible X range'},chart.fitVisible?'visible':'all');
    const bridge=select(display,'Missing points','bridge',{gap:'Leave gaps',bridge:'Connect within each pass'},chart.bridge?'bridge':'gap');
    const missing=input(display,'Missing value label','missingText',chart.missingText??'—','text',{required:false,maxLength:16});
    const rows=select(display,'Rows per page','rowsPerPage',Object.fromEntries([25,50,100,250,500].map(n=>[n,String(n)])),chart.rowsPerPage??50);
    const follow=select(display,'Table paging','followCursor',{on:'Follow cursor',off:'Keep page'},chart.followCursor===false?'off':'on');
    const bridgeHelp=el(advanced,'p','Connecting gaps only changes the drawn line within each pass. Missing values remain empty in calculations and exports.','sd-source');
    bridge.onchange=()=>bridgeHelp.hidden=bridge.value!=='bridge';bridge.onchange();
    const chartHelp=el(advanced,'p','','sd-source');
    chartHelp.id=w.id+'-chart-help';chartHelp.setAttribute('role','status');
    for(const control of [mode,overlay])control.setAttribute('aria-describedby',chartHelp.id);
    function chartGuidance(){
      const x=chosen.find(f=>f.key===xKey),unit=f=>formats.get(f.key)?.unit||f.unit;
      const yUnits=new Set(chosen.filter(f=>f!==x).map(unit));
      const bars=mode.value==='bars'||mode.value==='auto'&&chosen.every(f=>isEvent(f.node));
      let note='';
      if(mode.value==='polar'&&(!x||!['°','rad'].includes(unit(x))))
        note='Polar needs an angle on X. Set an azimuth or another scalar in ° or rad as X.';
      else if(mode.value==='strip'&&x)note='A scrolling strip uses UTC. Click X in the column list to restore time.';
      else if(mode.value==='bars'&&(x||chosen.some(f=>!isEvent(f.node))))
        note='Event bars require UTC and only conditions or intervals. Choose Auto for mixed fields.';
      else if(overlay.value==='overlay'&&!['polar','live'].includes(mode.value)){
        if(bars)note='Each event has its own lane so simultaneous contacts stay visible.';
        else if(yUnits.size>1)note='Overlay needs matching Y units. '+[...yUnits].map(u=>u||'unitless').join(', ')+' will appear in separate panes.';
      }
      if(!note&&chosen.length>32&&overlay.value==='lanes'&&mode.value!=='polar')
        note='Browse 32 lanes at a time. Choose Overlay for a single plot of matching units. Data exports include every page.';
      chartHelp.textContent=note;chartHelp.hidden=!note;
    }
    mode.onchange=()=>{width.parentNode.hidden=mode.value!=='strip';chartGuidance();};
    overlay.onchange=chartGuidance;mode.onchange();
    const notes=el(advanced,'textarea');
    notes.setAttribute('aria-label','Chart annotations');notes.placeholder='One annotation per line · UTC timestamp or X value, note';
    notes.value=(chart.annotations??[]).map(([v,s])=>(chart.x?v:utc(v)+'Z')+', '+s).join('\n');
    const end=el(host,'div','','sd-actions sd-generate');
    function generate(view,quick,copy=false){
      const source=quick??chosen;
      if(!source.length)throw new Error('Add a column from the field browser.');
      const lab=structuredClone(ctx.project.lab),bindings=providerIndex(lab),channels=source.map(f=>setBinding(f,lab,bindings));
      const selection={eventStep:searchStep.valueAsNumber};
      if(domain.value)selection.intervalId=filtersById.has(domain.value)?setBinding(filtersById.get(domain.value),lab):domain.value;
      if(groupId.value)selection.groupId=groupId.value;
      if(period.value==='custom')Object.assign(selection,getDates());
      if(method.value==='explicit')selection.instants=times.value.trim().split(/\r?\n/).map(t=>Date.parse(t.trim().replace(/Z$/,'')+'Z'));
      else if(method.value==='dataset'){
        if(!timeId.value)throw new Error('Import a time series to supply the sample instants.');
        selection.timeId=timeId.value;
      }else if(method.value==='peaks')Object.assign(selection,{peakId:peakId.value,extrema:extrema.value});
      else if(method.value!=='regular')selection.edges=method.value;
      const x=!quick&&xKey?channels[source.findIndex(f=>f.key===xKey)]:null;
      if(x&&source.length<2)throw Error('Add a vertical series or click X to restore the UTC axis.');
      const columns=Object.fromEntries(source.map((f,i)=>{
        const format=formats.get(f.key)??{};
        const fail=message=>{
          styleBox.open=true;stylePick.value=String(i);stylePick.onchange();
          styleBox.scrollIntoView({block:'nearest'});
          throw Error((format.label||f.node.name)+' · '+message);
        };
        const precision=format.digits??7;
        if(!Number.isInteger(precision)||precision<(['fixed','scientific'].includes(format.notation)?0:1)||precision>15)fail('Check the display precision, up to 15 digits.');
        if(format.weight!=null&&!(format.weight>=.5&&format.weight<=6))fail('Enter a stroke width between 0.5 and 6 px.');
        if(format.scale&&!(format.scale[0]<format.scale[1]&&Number.isFinite(format.scale[1]-format.scale[0])))fail('Enter increasing pane limits or clear both.');
        return [channels[i],format];
      }));
      const automatic=source.every(f=>isEvent(f.node))?'bars':'line';
      const layout={x,columns,overlay:overlay.value==='overlay',byPass:byPass.value==='pass',display:automatic};
      if(!quick){
        layout.display=mode.value==='auto'?automatic:mode.value;
        Object.assign(layout,{fitVisible:fit.value==='visible',bridge:bridge.value==='bridge',
          missingText:missing.value,rowsPerPage:+rows.value,followCursor:follow.value==='on'});
        layout.width=width.valueAsNumber;
        if(mode.value==='strip'&&(x||!width.checkValidity()))throw new Error('Use UTC as X and set a positive strip duration.');
        if(mode.value==='polar'&&(!x||!['°','rad'].includes(columns[x]?.unit||source.find(f=>f.key===xKey).unit)))throw new Error('Use an angular field as X for a polar chart.');
        if(mode.value==='bars'&&(x||!source.every(f=>isEvent(f.node))))throw new Error('Use only conditions and interval lists for event bars.');
        if(notes.value.trim())layout.annotations=notes.value.trim().split(/\r?\n/).map(line=>{
          const [first,...rest]=line.split(','),text=rest.join(',').trim();
          const v=x?Number(first):Date.parse(first.trim().replace(/Z$/,'')+'Z');
          if(!text||!first.trim()||!Number.isFinite(v))throw new Error('Each annotation needs a coordinate, a comma and a note.');
          return [v,text.slice(0,100)];
        });
      }
      if(min.value||max.value){
        if(!(max.valueAsNumber>min.valueAsNumber))throw new Error('Enter increasing Y limits or clear both limits.');
        layout.limits=[min.valueAsNumber,max.valueAsNumber];
      }
      if(threshold.value)layout.threshold=threshold.valueAsNumber;
      const id=!quick&&report&&!copy?report.id:short('report');
      let title=!quick&&name.value.trim()||source[0].node.name+(source[0].node.id?'':' · '+g.items.get(owner.value).name);
      if(copy&&title===report.name)title=title.slice(0,93)+' · copy';
      const item={id,channels,name:title.slice(0,100),stepSeconds:step.valueAsNumber,selection,view,chart:layout};
      const index=lab.reports.findIndex(r=>r.id===id);
      if(index>=0)lab.reports[index]=item;else lab.reports.push(item);
      apply(lab,id);
      if(!quick)checkpoint?.clear();
      w.close();return run({id,view});
    }
    const graphButton=btn(end,'Generate graph',()=>generate('plot',null,createCopy),'primary');
    const tableButton=btn(end,'Generate table',()=>generate('table',null,createCopy));
    const passButton=btn(end,'Pass summary',()=>generate('passes',null,createCopy));
    let createCopy=false;
    if(report){
      const label=el(end,'label','','sd-check'),check=el(label,'input');
      check.type='checkbox';label.append('Create separate report');
      check.onchange=()=>{
        createCopy=check.checked;
        graphButton.textContent=createCopy?'Generate graph':'Update graph';
        tableButton.textContent=createCopy?'Generate table':'Update table';
        passButton.textContent=createCopy?'Pass summary':'Update summary';
      };
      check.onchange();
    }
    btn(end,'Styles…',()=>styles(report?.id));
    if(work)btn(end,'Study…',()=>{w.close();return ctx.trade();});
    btn(end,'Access…',()=>access({owner:owner.value,partner:partner.value}));
    const recovered=options.recovered?.data;
    if(recovered){
      chosen=recovered.chosen;
      formats.clear();
      for(const [k,v] of recovered.formats)formats.set(k,v);
      for(const [k,v] of recovered.drafts)drafts.set(k,v);
      for(const [k,f] of recovered.filters){
        filtersById.set(k,f);domain.add(new Option(f.caption||f.node.name,k));
      }
      tab=recovered.tab;selectedKey=recovered.selectedKey;xKey=recovered.xKey;
      search.value=recovered.search;name.value=recovered.title;
      restoreFields(timing,recovered.timing);restoreFields(advanced,recovered.advanced);
      restoreFields(end,recovered.end);advanced.open=recovered.expanded;
      output.hidden=false;
    }
    drawColumns();refresh();
    if(recovered?.category){
      category.value=recovered.category;
      if(category.value){selectedKey=recovered.selectedKey;refresh();}
    }
    checkpoint=ctx.recovery.track(w.id,()=> (work?'Workbench':'Report')+' · '+(name.value||owner.selectedOptions[0]?.textContent||'New'),
      host,()=>({
        options:{owner:owner.value,partner:partner.value,reportId:report?.id,instants:options.instants},
        chosen,formats:[...formats],drafts:[...drafts],filters:[...filtersById],xKey,selectedKey,
        tab,search:search.value,category:category.value,title:name.value,timing:readFields(timing),
        advanced:readFields(advanced),end:readFields(end),expanded:advanced.open
      }),options.recovered);
    if(options.focusStyle&&report)requestAnimationFrame(()=>{
      if(!output.isConnected)return;
      // Skip the field browser when editing a plot on narrow screens.
      host.scrollTop+=output.getBoundingClientRect().top-host.getBoundingClientRect().top-12;
    });
    if(options.preset){
      for(const key of options.preset.keys){
        const f=fields.find(f=>f.key==='field:'+key);
        if(f)add(f,options.preset.x===key);
      }
      name.value=options.preset.title+' · '+g.items.get(owner.value).name;
      mode.value=options.preset.display??'line';mode.onchange();
    }
  }
  function styles(reportId){
    const w=windowFor('styles','Report styles'),host=w.body;
    const lab=ctx.graph.lab;
    if(lab.reports.length){
      const source=select(host,'Source report','report',list(lab.reports),reportId,true);
      const name=input(host,'Style name','style',ctx.graph.items.get(source.value).name);
      source.onchange=()=>name.value=ctx.graph.items.get(source.value).name;
      const row=el(host,'div','','sd-actions');
      function save(user){
        const style=reportStyle(ctx.project,source.value,name.value);
        if(user)localStorage.setItem(styleKey,JSON.stringify([style,...personal()]));
        else{ctx.styles.unshift(style);mark();}
        styles(source.value);
      }
      btn(row,'Save in scenario',()=>save(false));btn(row,'Save to My styles',()=>save(true));
    }
    const built=el(host,'div','','sd-actions');
    btn(built,'Quick plot / report…',()=>{w.close();reports();});
    el(host,'h3','Built-in styles');
    const physical=[...ctx.graph.objects.values()].filter(n=>n.record||n.point);
    const sat=physical.filter(n=>n.record),stations=physical.filter(n=>n.point);
    if(!sat.length)el(host,'p','Insert a satellite to use the orbit and station styles.');
    else{
      const main=select(host,'Spacecraft','vehicle',list(sat),ctx.selected);
      const ground=stations.length&&select(host,'Ground location','ground',list(stations),ctx.selected);
      const tools=el(host,'div','','sd-actions');
      for(const preset of [
        {title:'Subpoint',keys:['latitude','longitude','altitude']},
        {title:'Lighting',keys:['sunlit','penumbra','eclipse'],display:'bars'},
        ...(ground?[{title:'Station geometry',keys:['azimuth','elevation','range','rangeRate'],ground:true},
          {title:'Polar sky',keys:['azimuth','elevation'],ground:true,x:'azimuth',display:'polar'}]:[])
      ])btn(tools,preset.title,()=>{w.close();reports({owner:main.value,partner:preset.ground?ground.value:'',preset});});
    }
    for(const [scope,items] of [['Scenario',ctx.styles],['My styles',personal()]]){
      el(host,'h3',scope);
      if(!items.length)el(host,'p','No saved styles here yet.');
      for(const style of items){
        const row=el(host,'details');el(row,'summary',style.name);
        const bindings=style.roles.map(r=>[r.id,select(row,r.name,r.id,list([...ctx.graph.objects.values()].filter(n=>n.type===r.type)),r.id)]);
        const actions=el(row,'div','','sd-actions');
        btn(actions,'Generate copy',()=>{
          const bound=bindStyle(ctx.project,style,Object.fromEntries(bindings.map(([id,s])=>[id,s.value])));
          apply(bound.lab,bound.id);w.close();return run({id:bound.id});
        },'primary');
        btn(actions,'Remove style',()=>{
          if(!confirm('Remove this style? Existing reports will remain.'))return;
          items.splice(items.indexOf(style),1);
          if(scope==='My styles')localStorage.setItem(styleKey,JSON.stringify(items));else mark();
          styles(reportId);
        });
      }
    }
  }
  return (kind,options={})=>kind==='access'?access(options):kind==='styles'?styles(options.reportId):reports({...options,workbench:kind==='workbench'});
}
