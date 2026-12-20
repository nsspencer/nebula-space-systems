import {circle,epoch} from './campaign-case.mjs';
export const site='point:harbor',sat=circle.id;
const object=(id,kind,spec)=>({action:'insert',kind,id,spec});
const pair={from:site,to:sat};
const field=(id,op)=>object(id,'component',{op,name:id,refs:pair});
const report=(id,name,key,stepSeconds)=>object(id,'report',{name,channels:[key],stepSeconds});
export const start=epoch,end=epoch+3600000,at=epoch+120000;
export const initial=[
  circle,object(site,'point',{label:'Harbor',latitude:22.5,longitude:-45,heightKm:0}),
  field('distance','range'),field('angle','elevation'),
  object('vis','access',{...pair,name:'Visibility',mask:5}),
  report('quick','Quick range','distance',60),report('slow','Slow range','distance',120),
  report('anglePlot','Angle plot','angle',60),
  {action:'configureWorkspace',spec:{views:[{id:'paper',name:'Paper map',camera:{view:'map'}}]}}
];
export const controls=[
  {action:'hide',window:'main',ids:[site]},{action:'show',window:'paper',ids:[site]},
  {action:'pin',ids:['vis']},{action:'seek',time:at},{action:'playback',rate:24,stepSeconds:15,transport:'pause'},
  {action:'focus',window:'paper',id:site},{action:'overlay',key:'rangePair',reports:['quick','slow']}
];
export const edit=(controls,extra={})=>({action:'configureWorkspace',spec:{controls,...extra}});
export const document=commands=>({version:1,commands});
