// Edit only presentation properties. Never clone the samples or the mission.
export const standard=['#70e1ed','#ffc889','#c9a6ff','#91e9bf','#f6a5bb','#a9caff'];
export const heatColors=['#152c58','#156281','#19acaf','#83dfc4','#ffdc8d'];
const symbols=['circle','rect','roundRect','diamond','triangle','pin','arrow'];
export function repaintStyles(instance,opts){
  // Avoid getOption(), which would clone all underlying chart samples.
  const before=instance.getModel();
  opts.legend.selected=before.getComponent('legend')?.option.selected;
  const range=before.getComponent('dataZoom')?.getPercentRange();
  if(range)for(const z of opts.dataZoom??[])[z.start,z.end]=range;
  instance.setOption(opts,{notMerge:true,silent:true});
}

// Reuse the exact data, axes, gaps and step/smoothing settings. A silent path
// underneath the original also works in the offline SVG and canvas renderers.
export function lineOutline(trace,style){
  const {areaStyle,label,...base}=trace;
  return {...base,z:1,silent:true,showSymbol:false,tooltip:{show:false},emphasis:{disabled:true},
    ...(trace.stack&&{stack:'outlines'}),lineStyle:{...trace.lineStyle,
      color:style.outlineColor??'#071323',width:trace.lineStyle.width+2*(style.outlineWidth??0),
      opacity:style.outlineWidth?trace.lineStyle.opacity??1:0}};
}

const append=(host,tag,text)=>{
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  host.append(node);
  return node;
};
const button=(parent,text,click)=>{
  const node=append(parent,'button',text);node.type='button';node.onclick=click;return node;
};
const words=s=>s[0].toUpperCase()+s.slice(1);
const keys=['color','weight','stroke','dash','opacity','outlineWidth','outlineColor','symbol','symbolSize','fillOpacity','outlierColor','smooth'];

export function traceEditor(parent,{before,read,paint,commit,studio=false,byPass=false}){
  const trigger=button(parent,'Trace style…',open);
  trigger.title='Edit individual trace colors, outlines and markers';
  trigger.setAttribute('aria-haspopup','dialog');
  if(before)before.before(trigger);
  let close;
  function open(){
    if(close)return;
    const original=read(),draft=structuredClone(original);
    let k=0,frame,previewed=false;
    const dialog=append(document.body,'dialog');
    dialog.className='trace-editor';
    dialog.setAttribute('aria-label','Trace style');
    if(trigger.getBoundingClientRect().left>innerWidth*.5)dialog.classList.add('left');
    const title=append(dialog,'header');
    append(title,'strong','Trace style');
    button(title,'×',()=>finish(false)).setAttribute('aria-label','Cancel trace edits');
    const choose=append(dialog,'select');
    choose.setAttribute('aria-label','Trace');
    for(const [i,s] of draft.series.entries())choose.add(new Option((i+1)+' · '+(s.name||s.field),i));
    choose.onchange=()=>{k=choose.selectedIndex;fields()};
    const controls=append(dialog,'section'),error=append(dialog,'output');
    error.setAttribute('role','status');
    const footer=append(dialog,'footer');
    button(footer,'Defaults',()=>{
      for(const key of keys)delete draft.series[k][key];
      if(['heatmap','pie','donut'].includes(draft.type))delete draft.palette;
      fields();queue();
    }).title='Reset appearance of this trace';
    button(footer,'Cancel',()=>finish(false));
    button(footer,'Apply',()=>finish(true));
    const show=()=>{
      cancelAnimationFrame(frame);frame=null;
      try{paint(draft);error.textContent='';previewed=true;return true}
      catch(e){error.textContent=e.message;return false}
    };
    function queue(){frame??=requestAnimationFrame(show)}
    function finish(ok,disposing=false){
      if(ok){
        const invalid=controls.querySelector(':invalid');
        if(invalid){invalid.reportValidity();return}
        if((frame!=null||!previewed||error.textContent)&&!show())return;
        try{commit(draft)}catch(e){error.textContent=e.message;return}
      }else if(previewed&&!disposing)paint(original);
      cancelAnimationFrame(frame);close=null;dialog.close();dialog.remove();
    }
    close=()=>finish(false,true);
    dialog.oncancel=e=>{e.preventDefault();finish(false)};
    dialog.onkeydown=e=>{
      e.stopPropagation();
      if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();finish(true)}
    };
    function fields(){
      controls.replaceChildren();
      const s=draft.series[k],type=s.type??draft.type,box=type==='boxplot',scatter=type==='scatter';
      const line=['line','step','area','cdf'].includes(type),palette=['heatmap','pie','donut'].includes(type);
      const row=(label,tag)=>{
        const wrap=append(controls,'label',label),node=append(wrap,tag);
        return node;
      };
      const input=(label,key,value,kind,min,max,target=s)=>{
        const node=row(label,'input');node.type=kind;node.required=true;
        if(kind==='number'){node.min=min;node.max=max;node.step='any'}
        node.value=value;
        node.oninput=()=>{
          if(!node.validity.valid)return;
          target[key]=kind==='number'?node.valueAsNumber:node.value;
          queue();
        };
      };
      const choice=(label,key,value,items)=>{
        const node=row(label,'select');
        items.forEach(v=>node.add(new Option(words(v),v)));
        node.value=value;
        node.onchange=()=>{
          if(node.value==='automatic')delete s[key];else s[key]=node.value;
          queue();
        };
      };
      const color=s.color??(draft.palette??standard)[k%(draft.palette??standard).length];
      if(palette){
        const colors=draft.palette??(type==='heatmap'?heatColors:standard);
        const strip=append(controls,'div');
        for(const [i,c] of colors.entries()){
          const node=append(strip,'input');node.type='color';node.value=c;
          node.setAttribute('aria-label','Palette color '+(i+1));
          node.oninput=()=>{draft.palette??=[...colors];draft.palette[i]=node.value;queue()};
        }
      }else if(!byPass)input('Color','color',color,'color');
      else append(controls,'small','This chart assigns colors by pass.');
      if(line){
        if(studio)choice('Stroke','stroke',s.stroke??'auto',['auto','line','dash','step','points','both']);
        else choice('Stroke','dash',s.dash??'solid',['solid','dashed','dotted']);
        input('Width (px)','weight',s.weight??(studio?1.5:1.8),'number',studio ? .5 : .01,studio?6:12);
      }
      input('Outline (px)','outlineWidth',s.outlineWidth??(box?s.weight??1.8:palette?1:0),'number',0,12);
      input('Outline color','outlineColor',s.outlineColor??(box?color:'#071323'),'color');
      if(!studio){
        const uneven=type==='histogram'&&Array.isArray(draft.bins);
        const opacity=scatter ? .86 : uneven ? (draft.series.length>1 ? .52 : .96) : 1;
        input('Opacity (0–1)','opacity',s.opacity??opacity,'number',0,1);
        if(box||type==='area')input('Fill (0–1)','fillOpacity',s.fillOpacity??(box ? .314 : .28),'number',0,1);
        if(line||scatter||box&&!s.boxBounds&&draft.outliers!==false){
          if(box)input('Outlier color','outlierColor',s.outlierColor??'#ffbc78','color');
          choice(box?'Outlier shape':'Marker','symbol',s.symbol??(line?'automatic':'circle'),
            line?['automatic','none',...symbols]:symbols);
          input(s.sizeField?'Max size (px)':'Size (px)','symbolSize',s.symbolSize??(s.sizeField?24:scatter?7:box?6:5),'number',.01,100);
        }
      }
    }
    fields();dialog.showModal();
  }
  return {dispose(){close?.();trigger.remove()}};
}
