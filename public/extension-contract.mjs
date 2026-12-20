import {compositionSchema as schema} from './extension-schema.mjs';

const from=1797292800000,until=from+600000;
const example={format:'orbital-field-extension',version:2,source:'Power reserve demonstration',revision:'1.0',from,until,
  parameters:[{id:'primary',name:'Array power',unit:'W',value:120},{id:'auxiliary',name:'Backup power',unit:'W',value:30},
    {id:'efficiency',unit:'1',value:.8}],
  models:[{id:'regulator',ports:{p:'W',k:'1'},formula:'p * k',unit:'W'}],
  instances:[{id:'mainBus',model:'regulator',refs:{p:'primary',k:'efficiency'}},
    {id:'auxBus',model:'regulator',refs:{p:'auxiliary',k:'efficiency'}}],
  providers:[
    {id:'load',kind:'series',unit:'W',samples:[[from,60],[from+300000,150],[until,60]]},
    {id:'reserve',kind:'formula',name:'Power reserve',formula:'p + q - load',refs:{p:'mainBus',q:'auxBus',load:'load'},unit:'W'}
  ],
  constraints:[{id:'sufficient',value:'reserve',relation:'gte',threshold:0,unit:'W'}],
  objectives:[{node:'reserve',stat:'min',direction:'max',relation:'gte',threshold:0},{node:'sufficient',stat:'coverage',direction:'max'}],
  visualizations:[{id:'reserveChart',name:'Power reserve',channels:['mainBus','auxBus','load','reserve'],stepSeconds:10,
    display:'line',overlay:true,threshold:0,styles:{load:{color:'#d4b272',stroke:'dash'},reserve:{color:'#5bcdc0',weight:2,notation:'fixed',digits:2}}}]
};
export function extensionContract(){
  return structuredClone({version:2,inputSchema:schema,example,
    description:'Compose typed scalar models, constants, events, objectives and reports. Compile with of_extension. Review document, then use of_commands preview and commit. Pass objectives as recipe.metrics to of_study. Version 1 provider packages remain supported.',
    studyExample:{method:'grid',dimensions:[{node:'primary',key:'value',values:[90,120,180]}],
      metrics:example.objectives,stepSeconds:10,eventStep:1}});
}
