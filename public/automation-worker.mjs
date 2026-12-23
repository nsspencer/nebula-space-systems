// One request per worker. The Studio scheduler budgets these workers and
// termination is a real interrupt, including during synchronous integration.
import * as lib from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {applyActions} from './analysis-api.mjs';
import {chunkFor,analyzeTables,sampleBlock,tableLayout,readChunks,cellQuality,visualValue} from './automation-reports.mjs';
import {buildGraph,newEngine} from './lab-engine.mjs';
import {workerRuntime,withCoverageRuntime} from './coverage.mjs';
import {labTradeRows,labTradePlan,labTradeProject} from './lab-trade.mjs';
import {registry} from './studio-registry.mjs';
import {revisionKey} from './run-manifest.mjs';
import {expandScript} from './script-program.mjs';

function diff(before,after){
  const prior=registry(before),next=registry(after),changes=[];
  const all=new Set([...prior.items.keys(),...next.items.keys()]);
  for(const id of all){
    const a=prior.items.get(id),b=next.items.get(id);
    if(!a||!b)changes.push({id,kind:a?'removed':'added',name:(a??b).name});
    else if(JSON.stringify(a)!==JSON.stringify(b))changes.push({id,kind:'changed',name:b.name});
  }
  const impact=new Set(),preserved=new Map();
  const timeChanged=['start','end','epoch'].some(k=>before[k]!==after[k]);
  const priorLimits=before.workspace?.constraints??{},nextLimits=after.workspace?.constraints??{};
  const altered=Object.keys({...priorLimits,...nextLimits}).filter(k=>JSON.stringify(priorLimits[k])!==JSON.stringify(nextLimits[k]));
  const timingChanged=JSON.stringify(before.workspace?.calculation)!==JSON.stringify(after.workspace?.calculation);
  for(const index of [prior,next]){
    const keys=changes.map(c=>c.id).filter(key=>index.items.has(key));
    if(!keys.length)continue;
    const scenarioInputs=timeChanged?undefined:[...altered];
    if(!timeChanged&&(timingChanged||before.mask!==after.mask)){
      for(const n of index.items.values()){
        if(timingChanged&&['grid','report','coverage','experiment'].includes(n.type)||
           before.mask!==after.mask&&(n.op==='access'||n.relationship||n.type==='coverage'))scenarioInputs.push(n.id);
      }
    }
    const result=index.impact(keys,{scenarioInputs});
    for(const r of result.affected)impact.add(r.id);
    for(const r of result.preserved)preserved.set(r.id,r);
  }
  return {changes,affected:[...impact],preserved:[...preserved.values()]};
}

function emitRows(rows,offset,total,quality){
  self.postMessage({progress:total?(offset+rows.length)/total:1,chunk:chunkFor(rows,offset,quality),total});
}

// Preserve the original rows for of_results, including nested explanation
// details and vector values. Only project scalar cells into the typed table.
function resultTable(result,target,run){
  const table={name:target.name,revision:run.revision,epoch:run.epoch,run,columns:[]};
  const text=id=>({id,type:'text'}),time=id=>({id,type:'time',unit:'ms'});
  const number=(id,unit)=>({id,type:'number',unit});
  const {columns}=table;
  if(result.kind==='routes'||result.kind==='intervals'){
    // A service interval, its routes and the known domain can overlap.
    // Keep both UTC boundaries without implying a unique alignment clock.
    const routes=result.kind==='routes';
    columns.push(text('set'));
    if(routes)columns.push(number('route','1'));
    columns.push(time('start'),time('end'),number('durationSeconds','s'));
    const rows=[];
    function add(set,intervals,route){
      for(const r of intervals)rows.push({set,...(route!=null&&{route}),...r,durationSeconds:(r.end-r.start)/1000});
    }
    add(routes?'service':'yes',result.yes);
    add('known',result.known);
    if(routes)result.routes.forEach((list,i)=>add('route',list,i+1));
    return {rows,table,...(routes?{routes:result.routes.length}:{boundaries:result.boundaries,run:result.run})};
  }
  if(result.kind==='explain'){
    // One tree can mix watts, angles, booleans and vector positions. Never
    // aggregate their values as one quantity with an invented common unit.
    columns.push(text('id'),number('depth','1'),...['name','type','operation','valueText','unit','formula','source','frame'].map(text),time('epoch'));
    const rows=result.rows.map(r=>({...r,valueText:r.value==null?null:JSON.stringify(r.value)}));
    return {rows,table};
  }
  const row={...result};
  table.time='time';
  columns.push(text('kind'),time('time'),text('id'));
  const field=id=>({...number(id,result.unit),...(target.external?.frame&&{frame:target.external.frame})});
  if(target.type==='vector'||!target.op){
    for(const [i,key] of ['x','y','z'].entries()){
      columns.push(field(key));
      row[key]=row.value?.[i]??null;
    }
  }else if(['interval','condition'].includes(target.type))columns.push({id:'value',type:'boolean'});
  else columns.push(field('value'));
  columns.push(text('unit'));
  return {rows:[row],table};
}

function run(project,request,blockSize,runtime,emit=emitRows){
  const engine=newEngine(lib,astronomy),graph=buildGraph(project);
  const target=graph.items.get(request.id);
  const mode=request.mode??'run';
  const paged=mode==='run'&&target.type!=='grid';
  let offset=0;
  const next=()=>withCoverageRuntime(runtime,()=>engine.run(project,paged?{...request,block:{offset,count:blockSize}}:request));
  const first=next();
  const common={id:request.id,kind:first.kind,request,signature:revisionKey(graph.signature(request.id,0))};
  const run=first.run??{revision:revisionKey(common.signature,JSON.stringify(request),String(first.time??'')),
    source:request.id,epoch:project.epoch,start:project.start,end:project.end,settings:{...request,stepSeconds:first.stepSeconds??request.stepSeconds}};
  if(first.kind==='report'||first.kind==='grid'){
    const table=tableLayout(first,run);
    let result=first,columns;
    for(;;){
      const {columns:head,rows,quality}=sampleBlock(result,table);
      columns??=head;
      const total=result.block?.total??rows.length;
      emit(rows,offset,total,quality);
      offset+=rows.length;
      if(offset>=total)break;
      if(!rows.length)throw Error('The report stopped advancing.');
      result=next();
    }
    return {...common,table,columns,total:offset,stepSeconds:first.stepSeconds};
  }
  const {rows,table,...metadata}=resultTable(first,target,run);
  const keys=new Set(table.columns.map(c=>c.id));
  for(const row of rows)for(const key of Object.keys(row))keys.add(key);
  emit(rows,0,rows.length);
  return {...common,...metadata,table,keys:[...keys],total:rows.length};
}

async function passes(project,args){
  const {computeOrbitAnalysis,EVENT_STEP_MS}=await import('./orbit-analysis.mjs');
  const {intervalRun}=await import('./analysis-panel.mjs');
  const {locationAt}=await import('./geography.mjs');
  const {vehicle,station,table:selected,minElevation=project.mask,start=project.start,end=project.end}=args;
  const record=project.records.find(r=>'sat:'+r[0]===vehicle);
  const point=project.targets.find(p=>'point:'+p.id===station);
  const lighting=selected==='lighting';
  if(!record)throw Error('Choose a spacecraft from the mission.');
  if(!lighting&&selected!=='access')throw Error('Choose the access or lighting table.');
  if((station||!lighting)&&(!point||point.geometry&&point.geometry.kind!=='route'))
    throw Error('Choose a fixed station or moving route from the mission.');
  if(start<project.start||end>project.end||start>=end)throw Error('Choose an increasing UTC span inside the mission.');
  // The panel solver also calculates look angles. Spacecraft illumination
  // is independent of the observer, so lighting alone needs no station.
  const report=computeOrbitAnalysis(record,point??{latitude:0,longitude:0},start,minElevation,lib,end);
  const {epoch,sunlightMs,eclipseMs,penumbraMs}=report;
  const {inputs,...run}=intervalRun(report,record,point,lighting);
  const utc=id=>({id,type:'time',unit:'ms'}),number=(id,unit)=>({id,type:'number',unit});
  const columns=[utc('start'),utc('end'),number('durationSeconds','s'),{id:'light',type:'text'}];
  if(!lighting)columns.push(utc('peakTime'),number('peakElevation','deg'),number('azimuth','deg'),number('rangeKm','km'),
    number('sunElevation','deg'),number('latitude','deg'),number('longitude','deg'),number('heightKm','km'));
  const intervals=report[selected],total=intervals.length;
  for(let offset=0;offset<total;offset+=2048){
    const rows=intervals.slice(offset,offset+2048).map(item=>{
      const row={...item,durationSeconds:(item.end-item.start)/1000};
      if(!lighting){
        const site=locationAt(point,item.peakTime);
        Object.assign(row,{latitude:site?.latitude,longitude:site?.longitude,heightKm:site?site.heightKm??0:null});
      }
      return row;
    });
    emitRows(rows,offset,total);
  }
  return {kind:'passes',selected,vehicle,station,start:report.start,end:report.end,epoch,minElevation,
    stepSeconds:EVENT_STEP_MS/1000,lightingTotals:{sunlightMs,eclipseMs,penumbraMs},total,keys:columns.map(c=>c.id),
    table:{name:record[1]+' · '+selected,time:'start',epoch:project.epoch,revision:run.revision,columns,run}};
}

self.onmessage=async({data})=>{
  const {project,type,compute}=data;
  let runtime;
  const progress=progress=>self.postMessage({progress});
  try{
    let result;
    if(type==='passes'){
      result=await passes(project,data.args);
    }else if(type==='orbitCheck'){
      const {screenOrbit}=await import('./automation-physics.mjs');
      result=screenOrbit(data,lib,progress);
    }else if(type==='render'){
      const {renderMission}=await import('./agent-render.mjs');
      result=await renderMission(data,lib,progress);
    }else if(type==='chart'){
      const {chartModel}=await import('./mcp-chart.mjs');
      result=await chartModel(data.source,data.chart,{budgetBytes:compute.scratchMiB*1048576,progress});
    }else if(type==='figure'){
      const {renderFigure}=await import('./report-figure.mjs');
      result=await renderFigure(data.source,data.view,progress,compute.scratchMiB*1048576);
    }else if(type==='publishTable'){
      const {publishResultColumn}=await import('./result-channel.mjs');
      const {args:a,source,origin}=data,{table}=source;
      if(buildGraph(project).items.has(a.id))throw Error('Choose a new, unused calculation ID.');
      const fields=table.columns,scalar=a.row!=null;
      const col=fields.findIndex(f=>f.id===a.column),time=fields.findIndex(f=>f.id===(a.time??table.time));
      if(!['number','scalar'].includes(fields[col]?.type)||!fields[col].unit)throw Error('Select a numeric column with known units.');
      if(!scalar&&fields[time]?.type!=='time')throw Error('Choose a typed time column, or supply a row to publish a constant.');
      if(scalar&&(a.interpolation||a.gapSeconds!=null||a.time))throw Error('Remove time and interpolation options when selecting a constant.');
      const quantity={...fields[col],index:col,qualityIndex:fields.findIndex(c=>c.id===fields[col].qualityColumn)};
      const clock=scalar?null:{...fields[time],index:time};
      const rowAt=[],header=[fields[time]?.id??'Clock',fields[col].id];
      let index=0,scale=scalar?'constant':null;
      for await(const page of readChunks(source)){
        for(const [i,row] of page.rows.entries()){
          const quality=page.quality?.[i];
          if(scalar&&index+i!==a.row)continue;
          const stamp=scalar?null:Array.isArray(row)?row[time]:row[clock.id];
          if(!scalar){
            if(['missing','excluded'].includes(cellQuality(row,quality,clock)))throw Error('Unavailable clock at row '+(index+i+1)+'. Filter invalid timestamps first.');
            const next=typeof stamp==='number'?'ms':'utc';
            if(scale&&scale!==next)throw Error('Clock format changed within the source column.');
            scale=next;
          }
          // Retain an explicit gap. Dropping a flagged row could interpolate
          // an apparently valid value straight through the exclusion.
          rowAt.push([stamp,visualValue(row,quality,quantity)]);
        }
        index+=page.rows.length;
        if(scalar&&rowAt.length)break;
      }
      if(!rowAt.length)throw Error('No data at the selected rows.');
      const run={...table.run,scenarioRevision:origin,revision:table.revision,tableColumn:a.column,sourceRow:a.row,
        source:table.run?.source??'@table'};
      const output=publishResultColumn(project,{title:fields[col].name??a.column,metadata:{run},
        data:{header,count:rowAt.length,rowAt:i=>rowAt[i]},units:['',fields[col].unit]},
        {name:a.name,id:a.id,column:1,scale,interpolation:a.interpolation??'exact',gapSeconds:a.gapSeconds??0});
      result={id:a.id,project:output.project,rows:rowAt.length,unit:fields[col].unit,revision:output.manifest.revision,sourceRevision:origin};
    }else if(type==='library'){
      const {extractTool,instantiateTool,validateTool}=await import('./calculation-library.mjs');
      const graph=buildGraph(project),a=data.args;
      if(a.action==='extract'){
        const {name,description,expose,labels}=a;
        result={tool:extractTool(graph,a.id,{name,description,expose,labels})};
      }else{
        const tool=validateTool(a.tool);
        if(a.action==='validate')result={name:tool.name,inputs:tool.inputs,outputs:tool.outputs};
        else{
          for(const id of Object.keys(a.bindings??{}))if(!tool.inputs.some(input=>input.id===id))throw Error('Unknown tool binding '+id+'.');
          for(const id of Object.keys(a.overrides??{}))if(!tool.nodes.some(node=>node.id===id))throw Error('Unknown tool step '+id+'.');
          const built=instantiateTool(graph,tool,a.bindings,a.overrides);
          const commands=built.nodes.map(({id,name,op,params,refs})=>({action:'insert',kind:'component',id,spec:{name,op,params,refs}}));
          commands.push(...built.reports.map(({id,...spec})=>({action:'insert',kind:'report',id,spec})));
          const document={version:1,commands};
          applyActions(project,document,lib);
          result={id:built.id,name:built.name,outputs:built.outputs,document};
        }
      }
    }else if(type==='terrain'){
      const {terrainHorizon,stationHorizon}=await import('./station-horizon.mjs');
      const {id,liftDeg=0}=data.args;
      const point=buildGraph(project).objects.get(id)?.point;
      if(!point||point.geometry)throw Error('Choose a fixed station for the horizon.');
      const {text,source,height,peak}=await terrainHorizon(point);
      const {settings:horizon}=stationHorizon(point,{profile:text,site:source,liftDeg,builtUTC:new Date().toISOString()});
      const values={...project.workspace?.constraints?.[id],horizon};
      const document={version:1,commands:[{action:'constraints',id,values}]};
      applyActions(project,document,lib);
      result={id,source:'ETOPO 2022',observerKm:height,peakDeg:peak,document};
    }else if(type==='freezeReport'){
      const {reportEvidence}=await import('./report-evidence.mjs');
      const {request}=applyActions(project,{version:1,commands:[],request:data.request},lib);
      runtime=await workerRuntime(project,compute);
      const raw=withCoverageRuntime(runtime,()=>newEngine(lib,astronomy).run(project,{...request,mode:'run',block:data.block}));
      const {rows,quality}=sampleBlock(raw,tableLayout(raw,{revision:'verify'}));
      let verified=0;
      for(const chunk of data.chunks){
        const other=JSON.parse(await chunk.blob.text());
        const begin=Math.max(data.block.offset,chunk.offset),end=Math.min(data.block.offset+data.block.count,chunk.offset+chunk.count);
        for(let i=begin;i<end;i++){
          const k=i-chunk.offset;
          if(JSON.stringify((other.rows??other)[k])!==JSON.stringify(rows[verified])||
            JSON.stringify(other.quality?.[k]??{})!==JSON.stringify(quality[verified]??{}))
            throw Error('Report differs at row '+(i+1)+'. Re-run with matching settings before freezing.');
          verified++;
        }
      }
      if(verified!==rows.length||verified!==data.block.count)throw Error('Frozen range differs from the original result.');
      result=reportEvidence(project,buildGraph(project),raw,{name:data.name});
    }else if(type==='readReport'){
      const {savedRun}=await import('./run-manifest.mjs');
      const {raw}=data.snapshot,run=savedRun(data.snapshot);
      const table=tableLayout(raw,run);
      const {columns,rows,quality}=sampleBlock(raw,table);
      for(let i=0;i<rows.length;i+=2048)emitRows(rows.slice(i,i+2048),i,rows.length,quality.slice(i,i+2048));
      result={kind:'report',frozen:true,id:raw.id,total:rows.length,stepSeconds:raw.stepSeconds,table,columns};
    }else if(type==='exportTable'){
      const {exportPlan}=await import('./studio-export.mjs');
      const {summary,metadata,cases,chunks,end,chunked}=data;
      const {offset,preset}=metadata;
      let header,body=[];
      if(metadata.selection){
        const {propertyPage}=await import('./studio-data-tools.mjs');
        const {rows,...info}=propertyPage(project,buildGraph(project),metadata.selection,offset,data.pageSize);
        [header,...body]=rows;
        Object.assign(metadata,info);
      }else if(cases){
        [header,...body]=labTradeRows({...summary,rows:cases});
      }else{
        for(const part of chunks){
          const decoded=JSON.parse(await part.blob.text()),rows=decoded.rows??decoded;
          for(let i=Math.max(0,offset-part.offset);i<Math.min(rows.length,end-part.offset);i++)body.push(rows[i]);
        }
        header=summary.keys??summary.columns??[...new Set(body.flatMap(r=>Object.keys(r)))];
        if(!summary.columns||summary.keys)body=body.map(r=>Array.isArray(r)?r:header.map(k=>r[k]));
      }
      if(!metadata.selection&&body.length!==end-offset)throw Error('Source row count changed during export.');
      const fields=summary?.table?.columns??[];
      const byId=summary?.keys&&new Map(fields.map(field=>[field.id,field]));
      const columns=!cases&&!metadata.selection?header.map((name,i)=>byId?byId.get(name):fields[i]):[];
      const units=columns.map(col=>col?.type==='number'&&col.unit!=='1'?col.unit:undefined);
      // A stored epoch and a link delay can both be numeric milliseconds.
      // Only explicitly typed UTC columns should respond to a time preset.
      const timeColumns=columns.map(col=>col?.type==='time'&&col.unit==='ms');
      const plan=exportPlan({header,count:body.length,rowAt:i=>body[i]},{...preset,metadata,units,timeColumns});
      const filename=metadata.selection?metadata.selection.view??'properties':'results';
      result={...(metadata.selection?metadata:{}),name:filename+'.'+(preset.format??'csv'),mime:plan.type,columns:plan.labels,count:plan.count};
      if(chunked){
        const {artifactBuilder}=await import('./automation-transfer.mjs');
        const output=artifactBuilder(),encoder=new TextEncoder();
        let pending='';
        for(const record of plan.records()){
          pending+=record;
          if(pending.length>=65536){output.append(encoder.encode(pending));pending=''}
        }
        if(pending)output.append(encoder.encode(pending));
        result.artifact=output.finish();
      }else result.text=Array.from(plan.records()).join('');
    }else if(type==='design'){
      const {sources:requests,spec}=data.definition;
      const {inputTable}=await import('./report-input.mjs');
      const supplied=requests.map(({id},i)=>{
        const item=data.attachments?.[i];
        if(!item)return null;
        if(item.dataset)return inputTable(item.dataset,id);
        return {...item,table:{...item.table,id}};
      });
      if(requests.some(s=>s.request))runtime=await workerRuntime(project,compute);
      const sources=requests.map(({id,request:input},i)=>{
        if(supplied[i])return supplied[i];
        const {request}=applyActions(project,{version:1,commands:[],request:input},lib);
        const chunks=[];
        const out=run(project,request,2048,runtime,(rows,offset,total,quality)=>{
          chunks.push(chunkFor(rows,offset,quality));
          progress(.7*(i+(offset+rows.length)/Math.max(1,total))/requests.length);
        });
        if(!out.table)throw Error('Select a sampled report, calculation or grid.');
        return {total:out.total,chunks,table:{...out.table,id}};
      });
      result=await analyzeTables({sources,spec},msg=>self.postMessage({...msg,progress:.7+.3*msg.progress}));
      if(data.definition.view?.chart){
        const {validatePlot,withChart}=await import('./plot-schema.mjs');
        validatePlot(result.table,withChart(data.definition.view,null,true).chart,'view.chart');
      }
      if(data.definition.view?.map){
        const {resolveReportMap}=await import('./report-map.mjs');
        result.map=resolveReportMap(result.table.columns,data.definition.view.map);
      }
    }else if(type==='query'){
      const {summarize}=await import('./automation-query.mjs');
      result=await summarize(data,msg=>self.postMessage(msg));
    }else if(type==='transform'){
      result=await analyzeTables(data,msg=>self.postMessage(msg));
    }else if(type==='commands'){
      const document=expandScript(data.document);
      const {validateCommands}=await import('./command-catalog.mjs');
      const issues=validateCommands(document);
      if(issues.length){
        self.postMessage({failure:{...issues[0],issues}});
        return;
      }
      const batch=applyActions(project,document,lib,progress,data.studyOutputs);
      const {changed,selected,responses,request}=batch;
      const changes=changed?diff(project,batch.project):{changes:[],affected:[]};
      result={changed,selected,responses,request,...changes};
      if(changed&&data.commit)result.project=batch.project;
      if(request&&data.execute){
        runtime=await workerRuntime(batch.project,compute);
        result.answer=withCoverageRuntime(runtime,()=>newEngine(lib,astronomy).run(batch.project,request));
      }
    }else if(type==='plan'){
      const {recipe,titles,unused,cases,experiment}=labTradePlan(buildGraph(project),data.recipe);
      result={recipe,titles,unused,count:cases.length,estimate:experiment?.estimate};
    }else if(type==='promote'){
      const next=labTradeProject(project,data.recipe,data.index,lib,data.parameters,astronomy);
      result={...diff(project,next),project:next};
    }else if(type==='run'){
      const {request}=applyActions(project,{version:1,commands:[],request:data.request},lib);
      runtime=await workerRuntime(project,compute);
      result=run(project,request,data.blockSize,runtime);
    }else throw Error('Unknown automation task.');
    self.postMessage({result});
  }catch(e){self.postMessage({failure:{message:e.message||String(e),code:e.code,path:e.path,hint:e.hint}})}
  finally{runtime?.close()}
};
