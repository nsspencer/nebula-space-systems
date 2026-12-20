import test from 'node:test';
import assert from 'node:assert/strict';
import {displaySeries,displayNumber} from '../public/studio-chart.mjs';
import {reportRows,reportCSV} from '../public/lab-engine.mjs';

test('report units preserve source values and mark undefined log conversions as missing',()=>{
  const result={series:[
    {id:'p',name:'Power',unit:'W',values:[0.001,1,0,-2,null]},
    {id:'f',name:'Frequency',unit:'Hz',values:[4e6]},
    {id:'t',name:'Duration',unit:'s',values:[.005]},
    {id:'a',name:'Level',unit:'dBW',values:[0,-30,null]},
    {id:'b',name:'Output',unit:'dBm',values:[0,30,null]}
  ]};
  const before=structuredClone(result);
  const [power,frequency,duration,level,watts]=displaySeries(result,{missingText:'Missing',columns:{
    p:{unit:'dBm',notation:'fixed',digits:2},f:{unit:'MHz',notation:'scientific',digits:3},
    t:{unit:'ns'},a:{unit:'dBm'},b:{unit:'W'}
  }});
  assert.deepEqual(power.values,[0,30,null,null,null]);
  assert.deepEqual(level.values,[30,0,null]);
  assert.deepEqual(watts.values,[.001,1,null]);
  assert.equal(displayNumber(power.values[1],power),'30.00');
  assert.equal(displayNumber(power.values[3],power),'Missing');
  assert.equal(displayNumber(frequency.values[0],frequency),'4.000e+0');
  assert.equal(duration.values[0],5e6);
  assert.deepEqual(result,before);
});

test('typed export keeps sample order, exact values, pass metadata and vector gaps',()=>{
  const result={
    times:[0,1000],selection:{},domainName:'Test period',passes:[{start:0,end:1100,first:0,after:2}],
    series:[{name:'Vector',unit:'km',type:'vector',values:[[1,2,3],null]},
            {name:'Label',unit:'s',values:[.123456789123,null]}]
  };
  const rows=reportRows(result,false,[1,0]);
  assert.deepEqual(rows[0].slice(5),['Vector X km','Vector Y km','Vector Z km','Label s']);
  assert.deepEqual(rows[1].slice(0,5),[new Date(1000).toISOString(),'Test period',1,new Date(0).toISOString(),new Date(1100).toISOString()]);
  assert.deepEqual(rows[1].slice(5),[null,null,null,null]);
  assert.deepEqual(rows[2].slice(5),[1,2,3,.123456789123]);
  assert.match(reportCSV(result,false,[0]),/1,2,3,0\.123456789123/);
  assert.equal(reportRows(result,false,[]).length,1);
});
