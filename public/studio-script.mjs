import {componentTemplates,instantiateTemplate,operations} from './component-catalog.mjs';
import {buildGraph} from './lab-engine.mjs';
import {snapshot,validateScenario} from './scenarios.mjs';
import {exampleSurvey} from './studies.mjs';
import {linkField} from './studio-links.mjs';
import {coverageDefinition} from './definitions.mjs';

export const commands = [
  'list  ·  ops  ·  graph ID',
  'add ID OP {"name":"...","refs":{},"params":{}}',
  'link ID {"name":"...","source":"coverage:..."}',
  'set ID {"params":{"mask":5}}',
  'template PREFIX KEY {"satellite":"sat:…","point":"point:…"}',
  'report ID STEP_SECONDS CHANNEL_ID …',
  'grid ID {"component":"…","pointId":"…","south":0,…}',
  'run ID [STEP_SECONDS]  ·  at ID [ISO_UTC]',
  'remove ID  ·  help',
  'Lines beginning with # are comments. Edits apply together.',
].join('\n');

export function makeNode(id,op,{name,refs={},params={}}={}) {
  if (!Object.hasOwn(operations,op)) throw new Error('Unknown component '+op+'.');
  const spec=operations[op];
  return {id,name:name||spec.label,type:spec.type,op,refs,
    params:{...Object.fromEntries(spec.params.map(p=>[p.key,p.default])),...params}};
}

// Data-only recipes work offline and can be reviewed before execution. No JS evaluation.
export function compileRecipe(input,source) {
  const p=structuredClone(input);
  const lab=p.lab=buildGraph(p).lab;
  const out=[];
  let request,selected,changed=false;
  let line=0;
  for (const raw of source.split(/\r?\n/)) {
    line++;
    const text=raw.trim();
    if (!text||text.startsWith('#')) continue;
    try {
      const [cmd,id,arg,...rest]=text.split(/\s+/);
      const json=n=>snapshot(JSON.parse(text.split(/\s+/).slice(0,n).reduce((s,k)=>s.slice(k.length).trimStart(),text)||'{}'));
      if (cmd==='help') out.push(commands);
      else if (cmd==='ops') out.push(Object.keys(operations).join('  '));
      else if (cmd==='list') out.push([...buildGraph(p).items.values()].map(n=>n.id+'   '+n.name).join('\n'));
      else if (cmd==='graph') {
        const g=buildGraph(p);
        if (!g.items.has(id)) throw new Error('Unknown ID.');
        out.push([...g.walk(id)].map(k=>k+' ← '+g.inputs.get(k).join(', ')).join('\n'));
      } else if (cmd==='run'||cmd==='at') {
        selected=id;
        request={id,...(cmd==='at'?{mode:'at',time:arg?Date.parse(arg):undefined}:arg?{stepSeconds:+arg}:{})};
      } else {
        changed=true;
        selected=id;
        if(cmd==='add') lab.nodes.push(makeNode(id,arg,json(3)));
        else if(cmd==='link'){
          const {name=id,...spec}=json(2);
          lab.nodes.push(linkField(id,name,spec,['any','all'].includes(spec.reduction)));
        }
        else if(cmd==='template') {
          const rows=instantiateTemplate(arg,json(3),id);
          lab.nodes.push(...rows); selected=rows.at(-1).id;
        } else if(cmd==='report') lab.reports.push({id,name:id,channels:rest,stepSeconds:+arg});
        else if(cmd==='grid') lab.grids.push({name:id,...json(2),id});
        else if(cmd==='set'||cmd==='remove') {
          const list=[lab.nodes,lab.reports,lab.groups,lab.grids].find(l=>l.some(n=>n.id===id));
          const old=list?.find(n=>n.id===id);
          if (!old) throw new Error('Choose an editable item.');
          if(cmd==='remove') { list.splice(list.indexOf(old),1); selected=null; }
          else {
            const edits=json(2);
            for (const [key,val] of Object.entries(edits)) {
              if (['op','id','type'].includes(key)||!Object.hasOwn(old,key)) throw new Error('Unknown or read-only property '+key+'.');
              old[key]=['params','refs'].includes(key)?{...old[key],...val}:val;
            }
          }
        } else throw new Error('Unknown command. Enter help for syntax.');
        out.push(cmd+'   '+id);
      }
    } catch (err) { throw new Error('Line '+line+' · '+err.message); }
  }
  const project=validateScenario(p);
  const g=buildGraph(project);
  if (request&&!g.items.has(request.id)) throw new Error('Unknown ID '+request.id+'.');
  return {project,selected,request,changed,output:out.join('\n')};
}

export async function studioExample() {
  const project=await exampleSurvey();
  const {project:p}=compileRecipe(project,[
    'add elevation elevation {"name":"Station elevation","refs":{"from":"point:atlantic","to":"sat:3000000010"}}',
    'add contact access {"name":"Access above 5°","refs":{"from":"point:atlantic","to":"sat:3000000010"},"params":{"mask":5}}',
    'add sunlight illumination {"name":"Sun visible","refs":{"satellite":"sat:3000000010"}}',
    'add direction vector {"name":"Station line of sight","refs":{"from":"sat:3000000010","to":"point:atlantic"}}',
    'template panel power {"satellite":"sat:3000000010"}',
    'template radio radio {"satellite":"sat:3000000010","point":"point:atlantic"}',
    'report survey 30 elevation contact panel-watts panel-charge',
    'report downlink 15 radio-loss radio-margin radio-times',
    'grid footprint {"name":"Atlantic access","component":"contact","pointId":"point:atlantic","south":10,"north":70,"west":-75,"east":5,"spacing":5,"heights":[0,10],"stat":"coverage","stepSeconds":120}',
  ].join('\n'));
  p.lab.reports[0].name='Power & contact';
  p.lab.reports[1].name='Downlink budget';
  p.lab.groups.push({id:'fleet',name:'Aurora fleet',members:p.records.map(r=>'sat:'+r[0])});
  return p;
}

export const auroraSizing={
  method:'grid',stepSeconds:30,
  dimensions:[
    {node:'panel-watts',key:'areaM2',values:[.22,.3,.35,.5]},
    {node:'panel-charge',key:'capacityWh',values:[200,350,500]},
  ],
  metrics:[
    {node:'panel-charge',stat:'min',direction:'max',relation:'gte',threshold:60},
    {node:'panel-watts',stat:'parameter',key:'areaM2',direction:'min'},
    {node:'panel-charge',stat:'parameter',key:'capacityWh',direction:'min'},
  ],
};

export const serviceStudy={method:'grid',stepSeconds:10,
  dimensions:[{node:'point:atlantic',key:'mask',values:[10,20]},{node:'sat:3000000010',key:'perigeeKm',values:[550,650,750]}],
  metrics:[{node:'available',stat:'longestGap',direction:'min'},{node:'available',stat:'duration',direction:'max'},
    {node:'gap-value',stat:'initial'}]};

export async function atlanticExample(){
  const p=await studioExample(),role='sat:'+p.records[0][0],point='point:atlantic';
  p.name='Atlantic service';
  Object.assign(p.targets[0],{label:'Azores · example station',latitude:38.7,longitude:-27.2});
  p.workspace={...p.workspace,constraints:{[point]:{mask:10,maxRangeKm:0}},
    calculation:{stepSeconds:30,eventStep:10,inputFrame:'TEME'}};
  const d=coverageDefinition({id:'station',name:'Station · sunlit opportunities',targetIds:['atlantic'],
    settings:{mask:0,halfCone:90,lighting:'sunlight',inheritStationConstraints:true},
    sweep:{dimensions:[{parameter:'mask',values:[10,20]},{parameter:'fleetSize',values:[1,2,3]}],
      objectives:[{metric:'meanCoveragePct',direction:'max'},{metric:'figure:gap',direction:'min'}],
      constraints:[{metric:'spacecraft',relation:'lte',threshold:3}]},
    figures:[{id:'gap',name:'Longest sunlit service gap',metric:'longestGapS',statistic:'max'}]});
  p.coverageDefinitions.push(d);p.activeCoverageId=d.id;
  const add=(id,op,name,refs,params)=>makeNode(id,op,{name,refs,params});
  const nodes=p.lab.nodes;
  nodes.push({...add('inview','access','Station · geometric visibility',{from:point,to:role},{mask:0}),inheritConstraints:true},
    add('sunlit','sunlit','Array in full Sun',{satellite:role}),
    add('reserve','threshold','Battery at least 95%',{value:'panel-charge'},{relation:'gte',threshold:95}),
    add('ready','and','Power available',{a:'sunlit',b:'reserve'}),
    add('service','and','Contact with power',{a:'inview',b:'ready'}),
    linkField('available','Fleet · service',{source:'service',role,group:'fleet',reduction:'any'},true),
    linkField('best-angle','Fleet · best elevation',{source:'elevation',role,group:'fleet',reduction:'max'}),
    linkField('opportunity','Station · fleet in sunlit view',{source:'coverage:station'}),
    linkField('gap-value','Longest sunlit gap',{source:'figure:station:gap'}));
  p.lab.grids.push({name:'Powered service by location',id:'by-station',coverageId:d.id,component:'service',
    pointId:point,assetId:role,assets:'any',space:'mean',stat:'coverage',constraints:'inherit',stepSeconds:10});
  nodes.push(linkField('powered-percent','Powered service · time covered',{source:'by-station'}));
  nodes.find(n=>n.id==='panel-charge').name='Aurora 01 · battery charge';
  p.lab.reports.unshift({id:'service-report',name:'Station service',channels:['best-angle','opportunity','available','panel-charge'],
    stepSeconds:10,selection:{eventStep:10}});
  // Aurora 03 is serving the station near maximum elevation at this instant.
  p.time=Date.UTC(2026,11,15,17,28);
  p.selectedId=p.records[2][0];
  return validateScenario(p);
}
