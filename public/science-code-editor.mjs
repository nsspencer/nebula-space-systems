// Keep source editing native. Render only visible syntax and line markers,
// and keep debugging data out of the scenario and recoverable form.
import {sourceTools} from './science-code.mjs';

const keys=['breakpoints','watches','offset','count','maxEvents'];
const list=value=>Array.isArray(value)?value:String(value??'').trim().split(/[,\s]+/).filter(Boolean);
const integer=(value,label,min=1)=>{
  const n=Number(value);
  if(!String(value).trim()||!Number.isSafeInteger(n)||n<min)throw Error(label+' must be a whole number of at least '+min+'.');
  return n;
};
export function editorSettings(state){
  const settings={...state};
  for(const key of ['fontSize','offset','count','maxEvents']){
    if(settings[key]===undefined)continue;
    if(!String(settings[key]).trim()){delete settings[key];continue}
    if(key==='fontSize'){
      const n=Number(settings[key]);
      if(!Number.isFinite(n)||n<10||n>32)throw Error('Use a font size from 10 to 32 pixels.');
      settings[key]=n;
    }else settings[key]=integer(settings[key],{offset:'Array offset',count:'Array count',maxEvents:'Event limit'}[key],key==='offset'?0:1);
  }
  if(settings.breakpoints!==undefined)settings.breakpoints=[...new Set(list(settings.breakpoints).map(x=>integer(x,'Breakpoint')))];
  if(settings.watches!==undefined){
    settings.watches=[...new Set(list(settings.watches))];
    if(settings.watches.some(x=>!/^[_\p{ID_Start}][_\p{ID_Continue}]*$/u.test(x)||
      x.startsWith('__')||['constructor','prototype'].includes(x)))throw Error('Enter ordinary watch names separated by spaces or commas.');
  }
  return Object.keys(settings).length?settings:undefined;
}
function lineStarts(value){
  const indices=[0];
  for(let i=value.indexOf('\n');i>=0;i=value.indexOf('\n',i+1))indices.push(i+1);
  return indices;
}
function lower(items,test){
  let lo=0,hi=items.length;
  while(lo<hi){
    const i=lo+Math.floor((hi-lo)/2);
    if(test(items[i]))hi=i;else lo=i+1;
  }
  return lo;
}

export function scienceCodeEditor(ui,{program,definition:d,value,form,read,symbols,edit,moduleLine}){
  const {ctx:{el},row,button,area,field,select,section,notice,safe}=ui;
  const engine=d.engine==='transform'?'transform':'python',local=d.engine==='python';
  const settings={...d.editor,...form?.settings};
  const enabled=key=>settings[key]!==false;
  const toolbar=row(program);
  const cells=engine==='python'&&select(toolbar,'Source cell',[['0','Whole source']],'0');
  const box=el(program,'div','','sci-coder');
  const work=el(box,'div','','sci-work');
  const window=el(work,'div','','sci-edit-window');
  const gutter=el(window,'div','','sci-gutter'),lines=el(gutter,'div');
  const pane=el(window,'div','','sci-edit-pane');
  const layer=el(pane,'div','','sci-ink'),ink=el(layer,'pre');
  layer.setAttribute('aria-hidden','true');
  const input=area(pane,engine==='python'?'Python source':'Transform specification',value,15);
  input.className='sci-code';input.wrap='off';
  const suggestions=el(work,'div','','sci-complete');
  suggestions.setAttribute('role','listbox');
  suggestions.setAttribute('aria-label','Code suggestions');
  suggestions.hidden=true;
  const foot=row(work);
  const info=el(foot,'span','','sci-source'),diagnostics=el(work,'div','','sci-diagnostics');
  const trace=el(box,'aside','','sci-trace-view');
  trace.hidden=true;
  const pref=section(program,'Source settings',form?.pref);
  const debug=local&&section(program,'Debug settings',form?.debug);
  let starts,tools,lineHeight=21,cell=0,highlightLine,observer,focused=false,closed=false,frame;
  let currentSuggestions=[],activeSuggestion=0,breaks;
  let stopTrace=()=>{};
  program.classList.add('sci-program');
  const cursor=()=>Math.max(0,Math.min(input.value.length,input.selectionStart??0));
  const lineNumber=()=>lower(starts,start=>start>cursor());
  function options(extra={}){
    const refs=Object.fromEntries(Object.entries(symbols()).map(([key,array])=>
      [key,Array.isArray(array)?array.filter(v=>typeof v?.id==='string'&&v.id):[]]));
    return {engine,cursor:cursor(),highlight:enabled('highlight'),...refs,...extra};
  }
  function location(){
    const pos=cursor(),line=lineNumber();
    info.textContent='Ln '+line+' · Col '+(pos-starts[line-1]+1);
    if(cells){
      cell=tools.cells.findIndex(c=>c.start<=line&&line<=c.end);
      if(cell<0)cell=0;
      cells.value=String(cell);
    }
  }
  function jump(line,focus=true){
    if(closed)return;
    const n=Math.max(1,Math.min(starts.length,line));
    program.open=true;
    if(focus){
      input.focus({preventScroll:true});
      input.setSelectionRange?.(starts[n-1],starts[n-1]);
      input.scrollIntoView?.({block:'nearest'});
      location();
    }
    input.scrollTop=Math.max(0,(n-1)*lineHeight-(input.clientHeight??0)/3);
    input.scrollLeft=0;
    highlightLine=n;paint();
  }
  function toggle(line){
    const values=new Set(list(settings.breakpoints).map(v=>integer(v,'Breakpoint')));
    if(values.has(line))values.delete(line);else values.add(line);
    settings.breakpoints=[...values].sort((a,b)=>a-b);
    breaks.value=settings.breakpoints.join(', ');paint();edit();
  }
  function paint(){
    if(!input.style||!starts||closed)return;
    const font=Number(settings.fontSize);
    const size=font>=10&&font<=32?font:13;
    lineHeight=Math.round(size*1.6);
    const top=input.scrollTop,from=Math.max(0,Math.floor(top/lineHeight)-2);
    const end=Math.min(starts.length,from+Math.ceil(input.clientHeight/lineHeight)+6);
    const y=from*lineHeight-top;
    box.style.setProperty('--source-size',size+'px');
    box.style.setProperty('--source-line',lineHeight+'px');
    box.style.setProperty('--source-digits',(String(starts.length).length+2)+'ch');
    box.setAttribute('data-layout',settings.layout??'below');
    pane.setAttribute('data-highlight',String(enabled('highlight')));
    gutter.hidden=!enabled('lineNumbers');
    lines.replaceChildren();
    lines.style.transform='translateY('+y+'px)';
    if(!gutter.hidden){
      const marked=new Set(list(settings.breakpoints).map(Number));
      for(let i=from+1;i<=end;i++){
        const b=local?button(lines,String(i),()=>toggle(i)):el(lines,'span',String(i));
        if(local){
          b.setAttribute('aria-label','Toggle breakpoint line '+i);
          b.setAttribute('aria-pressed',String(marked.has(i)));
          b.tabIndex=-1;
        }
        b.classList.toggle('current',i===highlightLine);
      }
    }
    ink.replaceChildren();
    if(!enabled('highlight'))return;
    const source=input.value,stop=starts[end]??source.length,tokens=tools.tokens;
    ink.style.transform='translate('+(-input.scrollLeft)+'px,'+y+'px)';
    let at=starts[from];
    for(let i=lower(tokens,t=>t.end>at);i<tokens.length&&tokens[i].start<stop;i++){
      const {start,end,kind}=tokens[i];
      if(start>at)el(ink,'span',source.slice(at,start));
      el(ink,'span',source.slice(Math.max(at,start),Math.min(end,stop)),'sci-'+kind);
      at=end;
    }
    if(at<stop)el(ink,'span',source.slice(at,stop));
  }
  function refresh(){
    starts=lineStarts(input.value);
    tools=sourceTools(input.value,options());
    if(cells){
      cells.replaceChildren(...tools.cells.map((item,i)=>new Option(item.title+' · '+item.start+'–'+item.end,String(i))));
    }
    diagnostics.replaceChildren();
    for(const item of tools.diagnostics)button(diagnostics,'Line '+item.line+' · '+item.message,()=>jump(item.line));
    paint();location();
  }
  function insert(text,start=input.selectionStart,end=input.selectionEnd){
    input.focus({preventScroll:true});
    input.setRangeText(text,start,end,'end');
    input.dispatchEvent(new Event('input',{bubbles:true}));
    suggestions.hidden=true;
  }
  function complete(automatic=false){
    if(!enabled('completion'))return;
    if(!automatic)tools=sourceTools(input.value,options());
    const {prefix,completions}=tools;
    suggestions.replaceChildren();suggestions.hidden=true;
    if(automatic&&!prefix)return;
    activeSuggestion=0;
    currentSuggestions=completions.filter(s=>s!==prefix);
    const offset=cursor();
    for(const [i,word] of currentSuggestions.entries()){
      const b=button(suggestions,word,()=>insert(word,offset-prefix.length,offset));
      b.setAttribute('role','option');
      b.setAttribute('aria-selected',String(i===0));
      b.onmousedown=e=>e.preventDefault();
    }
    suggestions.hidden=!currentSuggestions.length;
    if(!automatic&&!currentSuggestions.length)notice('No matching suggestions here.');
  }
  input.oninput=()=>{
    highlightLine=undefined;
    stopTrace();
    refresh();
    if(input.ownerDocument?.activeElement===input)complete(true);
  };
  input.onscroll=()=>{
    if(frame)return;
    frame=requestAnimationFrame(()=>{frame=null;paint()});
  };
  input.onclick=()=>{suggestions.hidden=true;location()};
  input.onkeyup=location;
  input.onblur=()=>suggestions.hidden=true;
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.ctrlKey&&e.code==='Space'){e.preventDefault();e.stopPropagation();complete();return}
    if(suggestions.hidden)return;
    const n=currentSuggestions.length;
    if(['ArrowUp','ArrowDown'].includes(e.key)){
      const old=suggestions.children[activeSuggestion];
      old.setAttribute('aria-selected','false');
      activeSuggestion=(activeSuggestion+(e.key==='ArrowUp'?-1:1)+n)%n;
      const item=suggestions.children[activeSuggestion];
      item.setAttribute('aria-selected','true');item.scrollIntoView({block:'nearest'});
    }else if(e.key==='Tab')suggestions.children[activeSuggestion].click();
    else if(e.key==='Escape')suggestions.hidden=true;
    else{if(e.key==='Enter'||e.key.startsWith('Arrow'))suggestions.hidden=true;return}
    e.preventDefault();e.stopPropagation();
  };
  if(cells){
    cells.oninput=e=>e?.stopPropagation();
    cells.onchange=()=>jump(tools.cells[+cells.value].start);
    button(toolbar,'Insert cell',()=>{
      const end=cursor()===input.value.length,at=end?cursor():starts[lineNumber()-1];
      const newline=at&&input.value[at-1]!=='\n'?'\n':'';
      insert(newline+'# %% Cell '+(tools.cells.length+1)+'\n',at,at);
    });
  }
  async function launch(partial){
    const definition=read();
    if(definition.mode==='stream'||definition.vectorBatch)throw Error('Use whole input and clear Cases per vector batch before debugging.');
    stopTrace();
    const debug=Object.fromEntries(keys.filter(k=>definition.editor?.[k]!=null).map(k=>[k,definition.editor[k]]));
    if(partial)debug.through=tools.cells[cell].end;
    const job=await ui.debug(definition,debug);
    if(closed){void job.forget();return}
    trace.hidden=false;
    stopTrace=showTrace(ui,trace,job,jump,moduleLine);
  }
  if(local){
    button(toolbar,'Run through cell',()=>launch(true));
    button(toolbar,'Debug',()=>launch(false),'sci-primary');
  }
  const focus=button(toolbar,'Focus code',()=>{
    focused=!focused;
    ui.body.classList.toggle('sci-editor-focus',focused);
    focus.textContent=focused?'Show definition':'Focus code';
    ui.body.scrollTop=0;input.focus();
  });
  const suggest=button(foot,'Suggest',()=>{input.focus();complete()});
  suggest.title='Ctrl+Space to suggest, Tab to accept';
  suggest.disabled=!enabled('completion');
  if(local)button(foot,'Toggle breakpoint',()=>toggle(lineNumber()));
  const choice=(label,key,pairs,value)=>{
    const control=select(row(pref),label,pairs,String(settings[key]??value));
    control.onchange=()=>{
      settings[key]=key==='layout'?control.value:control.value==='true';
      suggest.disabled=!enabled('completion');suggestions.hidden=true;
      refresh();edit();
    };
  };
  if(local)choice('Inspector layout','layout',[['below','Below code'],['beside','Beside code']],'below');
  const binary=[['true','On'],['false','Off']];
  const prefs=row(pref);
  const chooseDisplay=(label,key)=>{
    const control=select(prefs,label,binary,String(enabled(key)));
    control.onchange=()=>{
      settings[key]=control.value==='true';suggest.disabled=!enabled('completion');
      suggestions.hidden=true;refresh();edit();
    };
  };
  chooseDisplay('Syntax colors','highlight');chooseDisplay('Line numbers','lineNumbers');chooseDisplay('Completion','completion');
  const font=field(prefs,'Font size (px)',settings.fontSize);
  font.inputMode='decimal';font.placeholder='13';
  font.oninput=()=>{settings.fontSize=font.value;paint()};
  el(pref,'small','Use Ctrl+Space to suggest, Tab to accept or Escape to dismiss. Save the definition to keep these settings.');
  if(local){
    el(debug,'small','Debug runs the analysis with approved inputs. Run through cell executes the prefix with inputs, parameters and column available, without calling analyze. Each snapshot shows the state before a line or at return. Traces are temporary.');
    const config=row(debug);
    for(const [key,label,placeholder] of [['breakpoints','Breakpoint lines','3, 7'],['watches','Watch names','Auto locals'],
      ['offset','Array offset','0'],['count','Array count','12'],['maxEvents','Event limit','80']]){
      const raw=settings[key];
      const input=field(config,label,Array.isArray(raw)?raw.join(', '):raw);
      input.placeholder=placeholder;
      if(key==='breakpoints')breaks=input;
      input.oninput=()=>{settings[key]=input.value;if(key==='breakpoints')paint()};
    }
    el(debug,'small','Mark lines using the gutter. Watch individual names separated by commas. Set a zero-based offset and count for sampled array values.');
  }
  const model=ui.ctx.project.science;
  const prior=[...(model?.runs??[])].reverse().filter(r=>r.analysis===d.id);
  const compare=section(program,'Compare source and results');
  const choices=[...model?.definitions?.filter(v=>v.id===d.id).map(v=>[v.id,'Saved definition',v])??[],
    ...prior.map(r=>[r.id,'Run · '+new Date(r.created).toISOString(),r.definition])];
  const actions=row(compare),diff=el(compare,'div');
  if(choices.length){
    const peer=select(actions,'Compare source with',choices.map(([key,title])=>[key,title]),choices[0][0]);
    button(actions,'Compare source',()=>{
      const base=choices.find(c=>c[0]===peer.value)[2];
      const result=sourceTools(input.value,options({highlight:false,against:base.source??JSON.stringify(base.spec,null,2)}));
      diff.replaceChildren();
      for(const item of result.diagnostics)el(diff,'p',item.message,'sci-warn');
      if(!result.diff.length&&!result.diagnostics.length)el(diff,'p','Source is identical.');
      for(const item of result.diff){
        button(diff,'Line '+item.line,()=>jump(item.line));
        if(item.before!==null)el(diff,'pre','− '+item.before,'sci-deleted');
        if(item.after!==null)el(diff,'pre','+ '+item.after,'sci-added');
      }
    });
    input.addEventListener('input',()=>diff.replaceChildren());
    peer.oninput=e=>e?.stopPropagation();
    peer.onchange=()=>diff.replaceChildren();
  }
  button(actions,'See dependencies',()=>ui.openTab('Dependencies'));
  if(prior.length)button(actions,'Compare results',()=>ui.openTab('Results'));
  return {input,jump,read:()=>editorSettings(settings),
    draft:()=>({settings,pref:pref.open,debug:!!debug?.open}),
    start(){
      refresh();
      if(globalThis.ResizeObserver){observer=new ResizeObserver(paint);observer.observe(input)}
    },
    dispose(){
      closed=true;
      observer?.disconnect();if(frame)cancelAnimationFrame(frame);
      stopTrace();
      ui.body.classList.toggle('sci-editor-focus',false);
    }};
}

const columns=['line','event','name','variables','message','file'];
function eventOf(row){return Array.isArray(row)?Object.fromEntries(columns.map((k,i)=>[k,row[i]])):row}
function showTrace(ui,host,job,jump,moduleLine){
  const {ctx:{el},row,button,notice,safe}=ui;
  let closed=false,version=0,index=0,page,first=0,total=0;
  function close(){
    if(closed)return;
    closed=true;host.hidden=true;host.replaceChildren();
    void job.forget();
  }
  const top=row(host),stamp=el(top,'strong','','sci-source');
  stamp.setAttribute('aria-live','polite');
  button(top,'Clear trace',close);
  const steps=row(host);
  const prev=button(steps,'Previous step',()=>move(index-1));
  const next=button(steps,'Next step',()=>move(index+1));
  const mark=button(steps,'Next breakpoint',()=>move(index+1,true));
  const last=button(steps,'Last event',()=>move(total-1));
  const panel=el(host,'div');
  function show(entry){
    panel.replaceChildren();
    stamp.textContent='Step '+(index+1)+' of '+total;
    prev.disabled=index===0;next.disabled=mark.disabled=last.disabled=index+1>=total;
    const {line,event,name,message,file}=entry;
    const id=/^nebula_package\/([^/]+)\.py$/.exec(file??'')?.[1];
    const place=[event,name,file,line?'line '+line:''].filter(Boolean).join(' · ');
    const warn=event==='error'||event==='truncated';
    el(panel,'strong',place,warn?'sci-warn':'sci-study-count');
    if(message)el(panel,'p',message,warn?'sci-warn':'sci-note');
    if(line>0){
      if(!id)jump(line,false);
      button(panel,event==='error'?'Jump to error':'Jump to step',()=>id?moduleLine(id,line):jump(line));
    }
    const locals=typeof entry.variables==='string'?JSON.parse(entry.variables||'{}'):entry.variables??{};
    if(!Object.keys(locals).length)el(panel,'p','No recorded variables at this event.','sci-note');
    for(const [key,value] of Object.entries(locals)){
      if(value&&Array.isArray(value.values)){
        const view=el(panel,'details');
        view.open=true;
        el(view,'summary',key+' · '+value.type+' ['+value.shape.join(' × ')+']');
        const list=el(view,'dl','','sci-metrics');
        for(const [i,x] of value.values.entries()){
          const item=el(list,'div');
          el(item,'dt','['+(value.offset+i)+']');el(item,'dd',JSON.stringify(x));
        }
      }else el(panel,'pre',key+' = '+JSON.stringify(value));
    }
  }
  async function move(to,find=false){
    const request=++version;
    let candidate=to;
    do{
      if(!page||candidate<first||candidate>=first+page.length){
        const start=Math.floor(candidate/50)*50;
        const result=await job.page(start);
        if(closed||request!==version)return;
        first=start;page=result.rows.map(eventOf);
        total=result.total??result.summary?.total??(result.next??first+page.length);
      }
      if(!page.length)throw Error('The debugger produced no trace rows.');
      if(to===0&&total===page.length){
        const failure=page.findIndex(v=>v.event==='error');
        if(failure>=0)candidate=failure;
      }
      if(!find||['breakpoint','error','truncated'].includes(page[candidate-first]?.event)){
        index=candidate;show(page[candidate-first]);return;
      }
      candidate++;
    }while(candidate<total);
    notice('No later recorded breakpoints.');
  }
  prev.disabled=next.disabled=mark.disabled=last.disabled=true;
  safe(async()=>{
    try{
      await move(0);
      if(!closed)notice('Trace ready. Step through recorded values or clear the trace. No result was retained.');
    }catch(e){close();throw e}
  })();
  return close;
}
