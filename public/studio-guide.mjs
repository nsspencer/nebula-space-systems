// Commands come from the active desk so disabled actions and shortcuts agree.
import {objectKind} from './studio-registry.mjs';
import {operations} from './component-catalog.mjs';
import {objectMatches} from './studio-browser.mjs';
import {scriptExamples} from './command-catalog.mjs';
import {reviewCommands} from './script-editor.mjs';
const topics=[
  ['scripts','Inspect and replay changes',['console','script','record','palette'],[
    'Press Ctrl+K and choose Scripts to review a command example. Replace the sample IDs with objects in your scenario before running it.',
    'Select an object and use Go to a property or tool → Inspect object in a script to obtain its ID and relationships.',
    'Save a starting copy. Open Utilities → Console and choose Record. When finished, choose End and Use edits. Check the program against the starting copy before running it.'],
    'Check works on a temporary project. Review commands and any embedded data before sharing. Navigation and mouse movements are outside the recording.'],
  ['customize','Customize your workspace',['customize','palette','workspaces','reset'],[
    'Choose View → Customize toolbar to add and reorder commands. Standard and compact spacing are saved in this browser.',
    'Press Ctrl+K and choose Commands to pin a shortcut with the star. Choose Calculations to search by quantity, operation or output type.',
    'Use Window → Open tools to return to a minimized tool without losing your draft. Double-click a panel divider to restore its default width.'],
    'Toolbar choices are personal to this browser. A saved workspace layout controls panel placement.'],
  ['start','Build your first mission',['object','constellation','scenario','access','report'],[
    'Choose File → New / Open. Set the epoch for new orbits and a UTC interval. Save in this browser or export a copy.',
    'Insert a spacecraft and a ground location. Select both with Ctrl-click and open Access. Choose the elevation mask and save the relationship.',
    'For multiple planes use Insert → Constellation. Choose the RAAN span, slot count and interplane phase. Use the resulting group in coverage or reports.',
    'Pin its intervals to the timeline. Click a bar to inspect the geometry at entry. Open Reports & Graphs for the quantities that explain it.'],
    'Catalog records use their pinned elements. Changing scenario time does not refresh them.'],
  ['properties','Objects and dependencies',['props','explore','dependencies','propertyData'],[
    'Double-click an object to edit it. Select a parent before inserting a child. Read the units beside each value and apply changes. Ctrl+Z and Ctrl+Y undo and redo property edits.',
    'Quantity explorer → Properties lists applied settings, units, sources and known bounds. Connections shows inputs and users. Select an upstream object to follow a calculation.',
    'Use Show users before removing an object. Edit the original input to refresh linked outputs.'],
    'A frozen result retains its original samples. An editable draft affects the model only when applied.'],
  ['explore','Plot and reuse quantities',['explore','workbench','create','inspectValue'],[
    'Choose an object and, for relative quantities, its partner. Find a value by name or unit and choose Set Y. For a vector choose magnitude or a component. Use Set X for a scatter plot.',
    'Choose a chart, UTC range and sample step. Run, then click the plot to seek. Select a histogram or cumulative distribution to inspect spread. Save the view to retain its sources and style.',
    'Under Use quantity create a formula, report, threshold event, map, study or viewer binding. For a map, select the ground location that will move through the grid.'],
    'Statistics count valid samples. Large time steps can skip short events. A quantity independent of location has no geographic variation.'],
  ['reports','Reports, units and exports',['report','styles','freeze','data'],[
    'Select an object, add report columns and set the time range, sampling and interval filter. Click a sample to inspect the scenario at its timestamp.',
    'Use Report styles to set axes and series. Choose Tile documents to compare two results or Freeze report to retain a baseline.',
    'Use Window to switch Earth views, result tabs and open tools. Choose Tabs to search, or Shift-click a second tab to compare. Float moves the results over the viewer. Fold brings the map back into focus.',
    'Focus a tab and use the arrow keys to switch, Alt+arrows to reorder, or Delete to close. Export agent results before disconnecting. Saved projects retain the order of regular result tabs.',
    'Use Export data to select columns, ranges and format. Review the units, UTC representation, missing values and precision before downloading.'],
    'Displayed precision is independent of numerical accuracy. Full files can include coordinates and private data.'],
  ['coverage','Coverage and delivery',['definition','coverage','schedule','precision'],[
    'Create a Coverage Definition. Choose assets, a region or point set, and whether observations must be simultaneous. Add a figure of merit for each question.',
    'Compare opportunity with actual collection and delivery. Include station reservations and realistic resource limits. A photographed location may miss the delivery deadline.',
    'Run with refined events and repeat at finer grid spacing. Review cells that changed before ranking designs.'],
    'Short passes can disappear at coarse cadence. Greedy schedules do not guarantee optimal delivery.'],
  ['engineering','Mission engineering',['engineering','pnt','vehicleSystems','schedule'],[
    'Select a spacecraft or a station. Mission engineering uses a selected location as the first candidate. Choose Assign station to link it and Edit stations to inspect its mask.',
    'Run the mission to see delivered products, engineering margins, events and the verification matrix. Select an interval to seek the scenario.',
    'Freeze a baseline, change the design and run again. Compare alternatives with common uncertainty draws. Apply keeps settings with the project.'],
    'The integrated mission uses a reduced-order vehicle, sampled operations and a synthetic signal bench. Inspect assumptions before interpreting margins.'],
  ['pnt','Positioning, navigation and timing',['pnt','estimation','report'],[
    'Choose a receiver on a point, route or spacecraft. Duplicate a study to try another architecture. A clock profile can supply several independent devices.',
    'Choose nominal GPS geometry or scenario transmitters. Configure the time transfer path and interruptions. Set the time basis for the requirements check.',
    'Size an oscillator on the Requirements tab. Run and inspect the fix availability, coast interval, guidance and raw observations. Click graphs to seek the scenario.',
    'Export the results or publish the selected time series to Workbench. Apply saves the clock library and studies with the scenario.'],
    'A single seeded run measures one realization. The clock design bound is pointwise. GNSS accuracy depends on geometry and the error model.'],
  ['radiation','Spacecraft radiation',['radiation','vehicleSystems','report'],[
    'Select an orbit, a time interval and a trapped environment. Set life to zero to integrate only that interval. A positive life repeats the mean exposure.',
    'Choose an Al depth sweep, geometry, part tolerance and margin. Add comparison orbits or external spectra. Include solar events explicitly.',
    'Mission can prepare orbit files for the separate AFRL solver. Load paired AE9 and AP9 results under Particle sources. Use Shielding to match reference geometry, thickness units and exposure days.',
    'Run and halve the time step. Inspect component doses, shielding, rates and displacement damage. Publish the sampled history for analysis or export tables and graphs.'],
    'The built-in AE8/AP8 climatology has no confidence levels. This is a preliminary design calculation. Verify environments, geometry, part response and margins independently.'],
  ['vehicle-systems','Power, thermal and attitude',['vehicleSystems','explore','study'],[
    'Select a spacecraft. Open Spacecraft systems and choose the run interval and numerical step. Check mass, inertia, wheel limits, mounting axes and the attitude target.',
    'Set array area, battery limits, operating loads, heat transfer and thrust. Run and inspect pointing error, wheel saturation, charge, temperatures and remaining mass together.',
    'Compare with a smaller step and check the energy balance. Publish the model to reuse its quantities in calculations and parameter studies.'],
    'The model follows the supplied orbit. It uses approximate environmental loads and no automatic wheel unloading.'],
  ['study','Compare alternative designs',['study','estimation','precision','validation'],[
    'Start with a working baseline. Choose a changeable input and specify levels or bounds. Choose a quantity, summary statistic and direction. Add feasibility limits separately.',
    'Run the parameter study, pin the baseline and inspect individual cases. Reopen promising alternatives as independent scenarios.',
    'Vary time resolution, geometry and environmental assumptions. Repeat close comparisons before drawing conclusions.'],
    'A best sampled design can still miss a better design outside the tested range.'],
  ['radio','Simulated radio systems',['rfEquipment','rfLink','rfSpectrum','rfOperations'],[
    'Insert simulated equipment, choose a signal, link endpoints and local or shared receiver settings. Review antenna orientation and the units of power and gain.',
    'Open the spectrum and compare the modeled input and filtered powers. Receiver operations adds capacity, timing, uncertainty and channel availability.',
    'Use RF coverage & trades to examine sensitivity. Export the assumptions with the results.'],
    'These are synthetic signals. Live visual cloud cover is independent of the propagation inputs. No hardware telemetry or real traffic is processed.'],
  ['compute','Local computation',['compute','precision','validation'],[
    'Start with automatic selection. Run the benchmark on this device before setting a worker limit or a preferred kernel.',
    'Compare wall time and the numerical agreement checks for the same workload. Small runs often finish faster without extra workers.',
    'Use the fallback information to check the actual path. Large studies still need enough memory and time.'],
    'WebAssembly and graphics acceleration apply to eligible operations. Available hardware and browser features vary.'],
  ['validation','Validate a result',['validation','precision','estimation'],[
    'Open Validation dashboard. Run a quick check or the full reference suite and inspect the provenance and units for each metric.',
    'Set tolerances with a documented reason, pin a baseline and compare later runs. Check missing results and measured forecast errors separately.',
    'For a new mission, repeat the analysis with smaller steps. Use an independent ephemeris and confirm the time system and coordinate frame.'],
    'Passing the reference suite checks known cases. It does not certify an arbitrary scenario or live TLE accuracy.'],
  ['workspace','Tools and monitors',['workspaces','monitors','camera','reset'],[
    'Drag tool headers to move them. Use the position list to dock left, right or bottom, maximize, or tile all open tools. Drag the lower right corner of a floating panel to resize it.',
    'Save a named layout from Window. Reapply it in another scenario, then open the tools to reuse their positions. Reset layout recovers misplaced panels.',
    'Choose Separate windows to open another view or report. Move it to the monitor you prefer. Allow popups for this site if necessary.'],
    'A layout carries sizing and placement. Save the scenario to keep its cameras, documents, inputs and calculations.'],
  ['templates','Save, reuse and recover',['templates','projects','library','file'],[
    'Save a full template to reuse a mission. Use template creates an independent copy. The original remains available. Save a tool for a reusable calculation.',
    'Use Project library to move file revisions between devices. Download full scenario files for private backups, and inspect the reduced scope before sharing.',
    'Use the same browser profile and site address when returning. A localhost address and a LAN address have separate local libraries.'],
    'Clearing site data can remove local projects, templates and settings. Keep backups outside the browser.']
];
const matching=(value,q)=>q.trim().toLowerCase().split(/\s+/).every(t=>value.toLowerCase().includes(t));
function topicFor(id=''){
  if(topics.some(t=>t[0]===id))return id;
  if(/rf|antenna|chain|spectrum/.test(id))return 'radio';
  if(/monitor|layout|camera|workspaces/.test(id))return 'workspace';
  if(/graph|style|column|export|data/.test(id))return 'reports';
  if(/spatial|schedule|access|sensor/.test(id))return 'coverage';
  if(/workbench|component|inspect/.test(id))return 'explore';
  if(/trade|estimation|precision/.test(id))return 'study';
  if(/library/.test(id))return 'templates';
  return id?'properties':'start';
}
export function guide(ctx,id){
  const {el,btn,input}=ctx,w=ctx.windowFor('guide','Studio guide','wide');
  const search=input(w.body,'Search the guide','guideSearch','','search',{required:false});
  const group=el(w.body,'div','','sg-layout'),nav=el(group,'nav'),article=el(group,'article');
  nav.setAttribute('aria-label','Guide topics');
  const commands=new Map(ctx.commandList().map(c=>[c.key,c]));
  let current=topicFor(id);
  function draw(){
    nav.replaceChildren();article.replaceChildren();
    const results=topics.filter(t=>matching(t.flat(2).join(' '),search.value));
    if(!results.length){el(article,'p','No matching topic. Try a command name or shorter search.');return;}
    const [key,title,actions,steps,limit]=results.find(t=>t[0]===current)??results[0];
    for(const [k,label] of results)btn(nav,label,()=>{current=k;draw();}).setAttribute('aria-pressed',String(k===key));
    el(article,'h3',title);
    const instructions=el(article,'ol');
    for(const step of steps)el(instructions,'li',step);
    el(article,'p',limit,'sg-note');
    const bar=el(article,'div','','qe-bar');
    for(const k of actions){
      const c=commands.get(k);if(!c)continue;
      const b=btn(bar,c.label,()=>{w.close();return ctx.command(k);});
      b.disabled=!!c.disabled;b.title=c.disabled||c.category;
    }
  }
  search.oninput=draw;draw();
  const footer=el(w.body,'div','','qe-bar');
  btn(footer,'Find a command or object',()=>ctx.command('palette'));
  btn(footer,'Keyboard shortcuts',()=>ctx.command('shortcuts'));
  btn(footer,'Examples and saved projects',ctx.newProject);
  const repository=document.querySelector('.mission-home .repo-link[href]');
  if(repository)footer.append(repository.cloneNode(true));
}
// The picker navigates active tools, existing definitions and operations
// separately. Index once per open, then render only the current page.
export function palette(ctx){
  const {el,btn,input,shortcuts}=ctx;
  const tools=ctx.openTools().filter(t=>t.id!=='palette');
  const w=ctx.windowFor('palette','Find a command or object','wide');
  const search=input(w.body,'Search Studio','term','','search',{placeholder:'Try range rate, a satellite, or a command',required:false});
  const nav=el(w.body,'div','','sg-scopes'),summary=el(w.body,'small','','sd-source');
  const results=el(w.body,'div','','sg-results'),pager=el(w.body,'div','','sg-page');
  summary.setAttribute('role','status');
  results.setAttribute('role','group');results.setAttribute('aria-label','Matches');
  const synonyms={
    props:'properties settings edit',file:'open import json save export project',explore:'data variables providers readout annotation',settings:'window properties windows layers viewer preferences',
    workbench:'calculations equations vectors scalars intervals',customize:'pin shortcuts favorites toolbar density',
    report:'plot chart graphs table',access:'visibility line of sight passes',units:'preferences units',
    coverage:'constellation revisit gap grid metric',study:'sweep trade sensitivity optimization',
    data:'export csv save as',library:'templates reuse',console:'script code',windows:'maps viewers'
  };
  const entries=[
    ...tools.map(tool=>({scope:'Open tools',category:tool.minimized?'Minimized':'Open tool',label:tool.title,key:tool.id,action:tool.activate})),
    ...ctx.commandList().map(c=>({...c,scope:'Commands',extra:synonyms[c.key],action:()=>ctx.command(c.key)})),
    ...[...ctx.graph.items.values()].map(n=>({scope:'Objects',category:objectKind(n),label:n.name,key:n.id,
      extra:[n.type,n.op,n.unit,n.record?'satellite spacecraft':'',n.point?'point ground station facility':''].join(' '),
      action:()=>{ctx.toggle('tree',true);ctx.pick(n.id);}})),
    ...scriptExamples().map(e=>({scope:'Scripts',category:'Example',label:e.label,key:'script '+e.label,
      extra:e.description,shortcut:e.changes?'With edits':'Read only',
      action:()=>reviewCommands(ctx,e.program(),'Example · '+e.label,
        e.description+' Review sample IDs, prerequisites and dates before using this example. Check runs on a temporary project copy.')})),
    ...Object.entries(operations).filter(([op,d])=>!d.internal&&!['formula','expression'].includes(op)).map(([op,d])=>({
      scope:'Calculations',category:d.group,label:d.label,key:op,shortcut:[d.type,d.unit].filter(Boolean).join(' · '),
      extra:d.description,action:()=>ctx.builder({op})}))
  ];
  for(const row of entries)row.text=[row.label,row.category,row.key,row.shortcut,row.extra].join(' ').toLowerCase();
  const tabs=new Map(),size=40;
  let scope='All',matches=[],list=[],page=0,pos=0;
  for(const name of ['All','Commands','Objects','Calculations','Scripts','Open tools']){
    const b=btn(nav,name,()=>{scope=name;filter();search.focus();});
    tabs.set(name,b);
  }
  const update=()=>{
    list.forEach((b,i)=>b.setAttribute('aria-current',String(i===pos)));
    list[pos]?.scrollIntoView({block:'nearest'});
  };
  function show(last=false){
    results.replaceChildren();pager.replaceChildren();list=[];
    const first=page*size,part=matches.slice(first,first+size);
    summary.textContent=matches.length?(first+1)+'–'+(first+part.length)+' of '+matches.length+' · ↑ ↓ to choose · Enter to open':
      scope==='Open tools'&&!tools.length?'No other tools open.':'No matches. Try fewer words or switch to All.';
    for(const item of part){
      const line=el(results,'div','','sg-command');
      const b=btn(line,'',()=>{w.close();return item.action();});
      b.disabled=!!item.disabled;b.title=item.disabled||item.extra||item.key;
      el(b,'small',item.category);el(b,'span',item.label);
      el(b,'small',item.disabled||item.shortcut||(item.scope==='Objects'?item.key:''));
      if(!b.disabled)list.push(b);
      if(item.scope==='Commands'&&shortcuts.eligible(item.key)){
        const star=btn(line,'',()=>{shortcuts.toggle(item.key);describe();},'sg-pin');
        function describe(){
          const on=shortcuts.has(item.key);
          star.textContent=on?'★':'☆';star.setAttribute('aria-pressed',String(on));
          star.title=(on?'Remove from toolbar':'Add to toolbar')+' · '+item.label;
          star.setAttribute('aria-label',star.title);
        }
        describe();
      }
    }
    pager.hidden=matches.length<=size;
    if(!pager.hidden){
      btn(pager,'Previous',()=>{page--;show();search.focus();}).disabled=page===0;
      el(pager,'small','Page '+(page+1)+' of '+Math.ceil(matches.length/size));
      btn(pager,'Next',()=>{page++;show();search.focus();}).disabled=first+size>=matches.length;
    }
    pos=last?Math.max(0,list.length-1):0;results.scrollTop=0;update();
  }
  function filter(){
    const term=search.value.toLowerCase().trim(),words=term.split(/\s+/);
    const all=entries.filter(e=>e.scope==='Objects'?objectMatches(e.text,words):words.every(t=>e.text.includes(t)));
    for(const [name,b] of tabs){
      b.setAttribute('aria-pressed',String(name===scope));
      b.title=(name==='All'?all:all.filter(e=>e.scope===name)).length+' matches';
    }
    matches=scope==='All'?all:all.filter(e=>e.scope===scope);
    if(term){
      const score=e=>{
        const name=e.label.toLowerCase().replace(/…$/,'');
        return name===term||e.key.toLowerCase()===term?4:name.startsWith(term)?3:name.includes(term)?2:
          words.every(t=>name.includes(t))?1:0;
      };
      matches.sort((a,b)=>score(b)-score(a));
    }else if(scope==='All'){
      const priority=e=>e.scope==='Open tools'?2:e.scope==='Commands'&&shortcuts.has(e.key)?1:0;
      matches.sort((a,b)=>priority(b)-priority(a));
    }
    page=0;show();
  }
  search.oninput=filter;
  search.onkeydown=e=>{
    if(!['ArrowDown','ArrowUp','Enter','PageUp','PageDown'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Enter')return list[pos]?.click();
    const forward=['ArrowDown','PageDown'].includes(e.key);
    if(e.key.startsWith('Page')||(forward?pos===list.length-1:pos===0)){
      const pages=Math.ceil(matches.length/size);
      if(pages){page=(page+(forward?1:-1)+pages)%pages;show(!forward);}
    }else if(list.length){pos+=forward?1:-1;update();}
  };
  filter();search.focus();
}
