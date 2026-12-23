import {indexedColumns,tableSpec} from './agent-camera.mjs';
import {caption,displayCell,mountPlot,geographicLayer} from './agent-render.mjs';
import {visualValue} from './automation-reports.mjs';
import {traceEditor} from './trace-editor.mjs';

// Page immutable worker output in place. No export grant, full-table clone or solver rerun.
export async function presentResult({job,page,mode,options={},at,seek,clock,guard,chartData,dismiss:onDismiss,arrange}){
  const box=document.createElement('aside');
  box.className='ai-result';
  box.dataset.kind=mode;
  box.setAttribute('aria-label','Agent results');
  box.innerHTML='<header><strong></strong><button aria-label="Close agent results">×</button></header><nav><button>Previous</button><span></span><button>Next</button><select aria-label="Plot series"></select></nav><p></p><figure><canvas height="180"></canvas></figure><div><table></table></div>';
  const [dismiss,prev,next]=box.querySelectorAll('button');
  const q=s=>box.querySelector(s),chart=q('canvas'),select=q('select'),table=q('table');
  let offset=0,closed=false,serial=0,viewer,mapCanvas,mapStatus,paintMap,jump,manual=false;
  let mounted,styles,drawId=0,visible=false,frame,sleep,title;
  const pageStyles=new Map();
  let chartWidth=Math.max(280,Math.min(553,innerWidth-64)),chartHeight=chartData?Math.min(335,Math.max(245,innerHeight*.46)):265;
  const figure=q('figure');
  const resize=()=>{
    cancelAnimationFrame(frame);
    if(!visible||!mounted?.resize)return;
    frame=requestAnimationFrame(()=>{
      if(!visible||closed||!mounted?.resize||!figure.clientWidth)return;
      const w=Math.max(300,figure.clientWidth),h=Math.max(205,figure.clientHeight);
      if(w===chartWidth&&h===chartHeight)return;
      mounted.resize(w,h);chartWidth=w;chartHeight=h;
    });
  };
  const observer=new ResizeObserver(resize);
  const show=on=>{
    visible=on;
    clearTimeout(sleep);
    if(on){observer.observe(figure);resize();paintMap?.(clock())}
    else{
      observer.disconnect();
      // Reclaim the high-DPI canvas backing store on inactive tabs without
      // discarding ECharts' zoom range, legend selection or computed series.
      sleep=setTimeout(()=>{
        if(!closed&&!visible&&mounted?.resize){mounted.resize(4,4);chartWidth=chartHeight=4}
      },15000);
    }
  };
  const close=()=>{
    closed=true;observer.disconnect();clearTimeout(sleep);cancelAnimationFrame(frame);
    styles?.dispose();mounted?.dispose();mounted=null;viewer?.destroy();viewer=null;box.remove();
  };
  if(chartData&&mode==='plot')q('nav').hidden=true;
  if(options.map){
    mapCanvas=document.createElement('canvas');mapCanvas.className='ai-map';
    mapStatus=document.createElement('small');
    q('div').before(mapCanvas,mapStatus);
  }
  dismiss.onclick=onDismiss;
  const expand=document.createElement('button');
  expand.textContent='Expand';
  expand.onclick=()=>{
    const content=box.closest('.sd-content');
    if(content)arrange(content.classList.contains('tall')?'reduce':'expand');
  };
  dismiss.before(expand);
  const expanded=new MutationObserver(()=>{expand.textContent=box.closest('.tall')?'Reduce':'Expand'});
  const cell=(tr,tag,label)=>{const c=document.createElement(tag);c.textContent=label;tr.append(c)};
  const count=options.count??120;
  const load=async start=>{
    const id=++serial;
    const {rows:raw,total,summary,next:after,quality=[]}=await page({offset:start,count});
    if(id!==serial||closed)return;
    offset=start;
    const rows=job.type==='study'?raw.map(row=>({...row,...row.parameters})):raw;
    const info=summary.table??{columns:Object.keys(rows[0]??{}).map(id=>({
      id,type:rows.some(r=>Number.isFinite(r[id]))?'number':'text'}))};
    const columns=indexedColumns(info),fields=tableSpec(info,{...options,offset:start||undefined},total);
    const source={table:info,page:{rows,quality},total:rows.length,offset};
    const model=options.map?await geographicLayer(source,options.map):null;
    if(id!==serial||closed)return;
    const time=columns.get(model?.settings.time||info.time),utc=i=>time&&visualValue(rows[i],quality[i],time);
    let cursor=at??clock();
    title=options.title?.trim()||options.chart?.title||info.name||job.input.request?.id||job.type;
    q('strong').textContent=title+' · '+mode;
    q('nav span').textContent=rows.length?(start+1)+'–'+(start+rows.length)+' of '+total:'No samples';
    prev.disabled=!offset;next.disabled=after==null;
    const prior=select.value||options.column;
    const choices=[...columns.values()].filter(c=>c.id!==(options.x??info.time)&&['number','scalar'].includes(c.type));
    select.replaceChildren(...(options.series?[new Option('Selected series','')]:[]),...choices.map(c=>new Option(caption(c),c.id)));
    if(choices.some(c=>c.id===prior))select.value=prior;
    select.hidden=!!chartData||mode==='table'||choices.length<2&&!options.series;
    chart.hidden=mode==='table'||!choices.length&&!chartData;
    q('div').hidden=mode==='plot'&&(!!chartData||choices.length>0);
    table.replaceChildren();
    const head=table.createTHead().insertRow();fields.forEach(c=>cell(head,'th',caption(c)));
    const body=table.createTBody();
    function go(i){
      const t=utc(i);
      if(Number.isFinite(t)){seek(t);paintMap?.(t)}
      for(const row of body.rows)row.classList.toggle('active',row.sectionRowIndex===i);
      if(viewer)body.rows[i]?.scrollIntoView({block:'nearest'});
    }
    rows.forEach((r,i)=>{
      const tr=body.insertRow();
      fields.forEach(c=>cell(tr,'td',displayCell(r,quality[i],c,options.digits)));
      if(time||model){tr.tabIndex=0;tr.onclick=()=>go(i);tr.onkeydown=e=>{if(e.key==='Enter')go(i)};tr.classList.toggle('active',utc(i)===cursor)}
    });
    const showError=e=>{q('p').textContent=e.message};
    async function draw(){
      if(chartData){
        if(mounted)return; // Paging the table must not reset zoom or resample the graph.
        const {mountChart}=await import('./mcp-chart.mjs');
        const plot=await mountChart(chart,chartWidth,chartHeight,chartData,()=>!closed&&id===serial,seek);
        if(!plot||closed||id!==serial){plot?.dispose();return}
        mounted=plot;resize();
        styles=traceEditor(q('header'),{before:expand,read:()=>chartData.chart,paint:plot.restyle,
          commit:chart=>{chartData.chart=chart}});
        const m=chartData.metadata,kind=m.type==='boxplot'?'Box and whisker':m.type;
        const summary=kind[0].toUpperCase()+kind.slice(1)+' · All '+m.rows.toLocaleString()+' rows'+(m.missing?' · '+m.missing+' missing or excluded':'')+
          (m.outliers!=null?' · '+m.outliers+(m.outliers===1?' outlier':' outliers'):'')+(m.excluded?.some(Boolean)?' · '+m.excluded.reduce((a,b)=>a+b,0)+' outside range':'');
        if(mode==='plot'&&options.chart?.title){
          q('strong').textContent=summary;q('strong').title=summary;q('p').hidden=true;
        }else q('p').textContent=summary;
        chart.setAttribute('aria-label',summary+' · '+m.series.join(', ')+(plot.timed?' · click a point to seek':''));
        return;
      }
      const renderId=++drawId;
      chart.onclick=null;
      styles?.dispose();styles=null;
      mounted?.dispose();mounted=null;
      if(mode==='table'){q('p').textContent=fields.length+' fields';return}
      if(!choices.length&&!options.series&&!options.column){q('p').textContent='No numeric column on this page.';return}
      const {title, ...view}=options;
      if(select.value&&(manual||!options.series&&!options.column)){
        view.column=select.value;delete view.series;
        if(manual)delete view.styles;
      }
      for(const id of view.series??[view.column])if(pageStyles.has(id))view.styles={...view.styles,[id]:pageStyles.get(id)};
      let plot;
      try{
        plot=await mountPlot(chart,chartWidth,chartHeight,source,view,()=>!closed&&id===serial&&renderId===drawId);
      }catch(e){
        if(e.code!=='NO_SAMPLES')throw e;
        chart.hidden=true;q('div').hidden=false;showError(e);return;
      }
      if(!plot||id!==serial||closed||renderId!==drawId){plot?.dispose();return}
      mounted=plot;resize();
      chart.hidden=false;q('div').hidden=mode==='plot';
      const {low,high,x,px,start:lo,end:hi,series}=plot;
      if(plot.restyle){
        const original=()=>({type:'line',series:series.map(({field,color,weight,stroke,outlineColor,outlineWidth})=>({
          field:field.id,name:caption(field),color,weight,stroke,outlineColor,outlineWidth,...pageStyles.get(field.id)
        }))});
        const stylesById=d=>Object.fromEntries(d.series.map(({field,name,...style})=>[field,style]));
        styles=traceEditor(q('header'),{before:expand,studio:true,read:original,paint:d=>plot.restyle(stylesById(d)),
          commit:d=>{for(const [id,style] of Object.entries(stylesById(d)))pageStyles.set(id,style)}});
      }
      const valid=series.reduce((n,s)=>n+s.valid,0);
      q('p').textContent='Page range · '+Number(low.toPrecision(7))+' to '+Number(high.toPrecision(7))+' · '+valid+' samples';
      chart.setAttribute('aria-label',(x?caption(x):'Row')+' · '+series.map(s=>caption(s.field)).join(', ')+(time?' · click to seek':''));
      if(time)chart.onclick=e=>{
        const cursor=e.offsetX/chart.clientWidth*chartWidth;
        if(!plot.inside(cursor,e.offsetY/chart.clientHeight*chartHeight))return;
        let distance=Infinity,nearest;
        rows.forEach((row,i)=>{
          const value=x?visualValue(row,quality[i],x):offset+i+1;
          if(!Number.isFinite(value)||value<lo||value>hi||!Number.isFinite(utc(i)))return;
          if(!series.some(s=>Number.isFinite(visualValue(row,quality[i],s.field))))return;
          const dx=Math.abs(cursor-px(value));
          if(dx<distance){nearest=i;distance=dx}
        });
        if(nearest!=null)go(nearest);
      };
    }
    select.onchange=()=>{manual=true;draw().catch(showError)};
    await draw();
    if(model){
      const {createRegionMap,regionBounds}=await import('./region-map.mjs');
      if(id!==serial||closed)return;
      jump=go;
      viewer??=createRegionMap(mapCanvas,site=>jump(site.offset));
      let frame;
      paintMap=t=>{
        if(!viewer)return;
        if(!frame||frame.epoch!==model.epochAt(t)){
          frame=model.frame(t);
          viewer.draw(frame,frame.scale);
          const label=model.settings.title+' · '+frame.sites.length+' sites on this page'+
            (frame.epoch==null?'':' · '+new Date(frame.epoch).toISOString())+
            (frame.invalid?' · '+frame.invalid+' invalid locations or times':'');
          mapStatus.textContent=label;mapCanvas.setAttribute('aria-description',label);
        }
      };
      paintMap(cursor);
      if(options.latitudeDeg!=null||options.zoom!=null){
        const fit=regionBounds(frame);
        const width=mapCanvas.clientWidth||Math.min(553,innerWidth-64);
        const height=mapCanvas.clientHeight||Math.max(180,Math.min(300,innerHeight*.34));
        viewer.setCamera({lat:options.latitudeDeg??fit.latitude,lon:options.longitudeDeg??fit.longitude,
          k:Math.min(width/360,(height-42)/180)*(options.zoom??1)});
      }
    }
    const move=n=>load(n).catch(showError);
    prev.onclick=()=>move(Math.max(0,offset-count));next.onclick=()=>move(after);
  };
  try{
    await load(options.offset??0);guard();at=null;
    return {title,element:box,chart:()=>chartData?.chart,close(){expanded.disconnect();close()},sync:t=>paintMap?.(t),
      visible(on){
        const content=box.closest('.sd-content');
        expanded.disconnect();
        if(on&&content){
          expand.textContent=content.classList.contains('tall')?'Reduce':'Expand';
          expanded.observe(content,{attributes:true,attributeFilter:['class']});
        }
        show(on);
      }};
  }catch(e){close();throw e}
}
