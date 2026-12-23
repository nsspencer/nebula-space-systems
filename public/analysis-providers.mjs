// Declarative extensions compile into standard Workbench channels. Files
// supply data and bounded expressions only. There is no plugin code loader.
import {unitInfo,coordinateContext} from './studio-units.mjs';
import {parseMeasurements} from './measurement-data.mjs';
import {compileScalar} from './component-math.mjs';
const check=(condition,message)=>{if(!condition)throw Error(message);};
function only(value,keys){
  check(value&&Object.getPrototypeOf(value)===Object.prototype,'Expected an external provider definition.');
  for(const key of Object.keys(value))check(keys.includes(key),'Unsupported provider field '+key+'.');
}
function label(text,limit=100){
  check(typeof text==='string'&&text.trim()&&text.length<=limit&&!/[\x00-\x1f]/.test(text),'Provide a short name, version and source for each external provider.');
  return text.trim();
}
function instant(t){
  check(Number.isSafeInteger(t)&&Math.abs(t)<=8640000000000000,'Provider validity and samples require UTC milliseconds.');
  return t;
}
export function checkProvider(node){
  const meta=node.external;
  const event=node.op==='threshold';
  only(meta,['version','source','revision','frame','from','until',...(event?['unit']:[])]);
  check(meta.version===1,'Unsupported provider schema version.');
  label(meta.source);label(meta.revision,50);
  check(typeof meta.frame==='string'&&(meta.frame==='Scalar'||coordinateContext(meta.frame)),'Choose Scalar or a recognized reference frame.');
  check(instant(meta.from)<=instant(meta.until),'Provider validity must be ordered.');
  check(['measurements','calculate','threshold'].includes(node.op),'Only measured, checked scalar and event extensions are supported.');
  if(event){
    check(node.type==='condition'&&node.refs?.value&&Object.keys(node.refs).length===1&&
      ['gte','lte'].includes(node.params?.relation)&&Number.isFinite(node.params.threshold),
      'Choose a scalar input, comparison and finite threshold.');
    check(typeof meta.unit==='string'&&meta.unit.length<=24,'Supply the threshold unit.');
    unitInfo(meta.unit);return;
  }
  if(node.op==='measurements'){
    check(node.params.outside==='missing'&&node.params.frame===meta.frame&&node.params.source===meta.source+' · '+meta.revision,
      'External data requires its declared source, frame and missing values outside the sampled range.');
  }else check(node.params.unitPolicy==='checked','External expressions must use checked units.');
  check(typeof node.params.unit==='string'&&node.params.unit.length<=24,'Supply a short output unit.');
  unitInfo(node.params.unit);
}
export function providerChannel(spec){
  const {kind}=spec;
  check(['series','formula','event'].includes(kind),'Choose a series, formula or event provider.');
  const series=kind==='series',event=kind==='event';
  only(spec,['id','name','kind','source','revision','frame','unit','from','until',...(series?
    ['samples','interpolation','gapSeconds']:event?['value','relation','threshold']:['formula','refs'])]);
  const {id,unit,frame='Scalar',from,until}=spec;
  const external={version:1,source:label(spec.source),revision:label(spec.revision,50),frame,from,until};
  const node={id,name:label(spec.name??id),type:'scalar',op:series?'measurements':'calculate',external};
  if(event){
    external.unit=unit;
    check(typeof spec.value==='string','Bind an event to a scalar ID.');
    Object.assign(node,{type:'condition',op:'threshold',refs:{value:spec.value},params:{relation:spec.relation,threshold:spec.threshold}});
  }else if(series){
    const {samples,interpolation='linear',gapSeconds=0}=spec;
    check(Array.isArray(samples)&&samples.length,'Supply [UTC ms, value] samples.');
    const csv=samples.map(row=>{
      const excluded=Array.isArray(row)&&row.length===3&&row[1]===null&&row[2]==='excluded';
      check(excluded||Array.isArray(row)&&row.length===2&&(row[1]===null||Number.isFinite(row[1])),
        'Use [UTC ms, value], [UTC ms, null] or [UTC ms, null, "excluded"].');
      return new Date(instant(row[0])).toISOString()+','+(excluded?'EXCLUDED':row[1]??'NA');
    }).join('\n');
    parseMeasurements(csv);
    check(['exact','hold','linear','nearest'].includes(interpolation)&&Number.isFinite(gapSeconds)&&gapSeconds>=0,
      'Choose an interpolation policy and nonnegative maximum gap.');
    check(samples[0][0]<=until&&samples.at(-1)[0]>=from,'The declared validity excludes every sample.');
    node.refs={};node.params={unit,source:external.source+' · '+external.revision,frame,csv,interpolation,gapSeconds,outside:'missing'};
  }else{
    const {formula,refs}=spec;
    check(refs&&Object.getPrototypeOf(refs)===Object.prototype&&Object.values(refs).every(id=>typeof id==='string'),'Bind scalar inputs by ID.');
    compileScalar(formula,Object.keys(refs));
    node.refs={...refs};node.params={unit,unitPolicy:'checked',formula};
  }
  checkProvider(node);
  return node;
}
export function describeProvider(node){
  checkProvider(node);
  const {id,name,external:{source,revision,frame,from,until},params:p}=node;
  const spec={id,name,source,revision,frame,from,until,unit:p.unit};
  if(node.op==='threshold')return {...spec,unit:node.external.unit,kind:'event',value:node.refs.value,relation:p.relation,threshold:p.threshold};
  return node.op==='measurements'?{...spec,kind:'series',samples:parseMeasurements(p.csv),interpolation:p.interpolation,gapSeconds:p.gapSeconds}:
    {...spec,kind:'formula',formula:p.formula,refs:{...node.refs}};
}
