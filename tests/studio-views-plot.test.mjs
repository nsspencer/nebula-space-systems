import test from 'node:test';
import assert from 'node:assert/strict';
import {analysisPlot,normalizeExplorations,sampleSummary} from '../public/studio-views.mjs';

// Inspect the actual SVG coordinates and handlers produced by the explorer.
class Element{
  constructor(tag){this.tag=tag;this.attributes={};this.children=[];}
  append(node){this.children.push(node);}
  setAttribute(key,value){this.attributes[key]=String(value);}
  style={};
  find(tag){return this.children.flatMap(c=>[...(c.tag===tag?[c]:[]),...c.find(tag)]);}
}
const start=Date.UTC(2026,0,1);
function plot(values,options={},offsets=values.map((_,i)=>1000*i),x){
  const [view]=normalizeExplorations([{id:'demo',name:'Test',kind:'line',y:'y',step:1,...options}]);
  const times=offsets.map(o=>start+o),series=[{id:'y',name:'Altitude',unit:'km',values}];
  if(x)series.push({id:'x',name:'Temperature',unit:'K',values:x});
  const model=sampleSummary({times,series},view);
  const root=new Element('root'),selections=[];
  const before=globalThis.document;
  let result;
  try{
    globalThis.document={createElementNS:(_,tag)=>new Element(tag)};
    result=analysisPlot(root,model,view,t=>selections.push(t));
  }finally{
    if(before===undefined)delete globalThis.document;else globalThis.document=before;
  }
  const group=root.find('g')[0];
  return {...result,selections,group,dots:group.find('circle'),trace:group.find('path')[0]?.attributes.d};
}
test('isolated samples separated by missing values and time filters stay visible and seekable',()=>{
  const {dots,trace,selections}=plot([1,null,2,3,4,NaN,5],{},[0,1000,2000,3000,9000,10000,11000]);
  assert.equal(dots.length,3);
  assert.equal(trace.match(/L/g).length,1);
  for(const dot of dots)dot.onclick();
  assert.deepEqual(selections,[start,start+9000,start+11000]);
  const split=plot([1,2],{},[0,10000]);
  assert.equal(split.dots.length,2);
  assert.equal(split.trace.includes('L'),false);
  const joined=plot([1,null,2],{join:true},[0,1000,10000]);
  assert.equal(joined.dots.length,0);
  assert.equal(joined.trace.match(/L/g).length,1);
});
test('one sample is centered on its own cadence instead of spanning years around epoch',()=>{
  const {dots,svg,selections,sync}=plot([42],{step:.2});
  assert.equal(dots.length,1);
  assert.equal(dots[0].attributes.cx,'398');
  dots[0].onclick();assert.deepEqual(selections,[start]);
  const ticks=svg.find('text').map(t=>t.textContent);
  assert.ok(ticks.includes('23:59:59.900')&&ticks.includes('00:00:00.100'));
  sync(start);
  assert.match(svg.find('text').at(-1).textContent,/00:00:00\.000\s+42/);
});
test('large sparse histories retain every marker without growing the DOM per point',()=>{
  const samples=Array.from({length:14000},(_,i)=>i%2?null:i);
  const {group,dots}=plot(samples);
  const points=group.find('path').find(n=>n.attributes['stroke-linecap']==='round');
  assert.equal(dots.length,0);
  assert.equal(points.attributes.d.match(/h0/g).length,7000);
  assert.ok(group.children.length<10);
});
test('CDF reduction preserves a large tied jump separated by a gap and clips the initial level',()=>{
  const values=[...Array(6000).fill(0),...Array.from({length:6000},(_,i)=>10000+i)];
  const {trace}=plot(values,{kind:'cdf'});
  assert.ok(trace.startsWith('M84 252H84.00V148.00H'));
  assert.ok(trace.endsWith('V44.00H712'));
  const cropped=plot([1,1,2,3],{kind:'cdf',low:1.5,high:2.5});
  assert.equal(cropped.trace,'M84 148.00H398.00V96.00H712');
});
test('scatter displays both endpoints when decimated, with an independent cursor label',()=>{
  const values=Array.from({length:7000},(_,i)=>i);
  const {dots,selections,svg,sync}=plot(values,{kind:'scatter',x:'x'},undefined,values);
  dots[0].onclick();dots.at(-1).onclick();
  assert.deepEqual(selections,[start,start+6999000]);
  sync(start+6999000);
  const labels=svg.find('text');
  const stride=labels.find(t=>t.textContent==='Stride 2');
  assert.notEqual(stride.attributes.y,labels.at(-1).attributes.y);
  assert.match(labels.at(-1).textContent,/6999/);
});
