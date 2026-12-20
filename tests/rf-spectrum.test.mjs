import test from 'node:test';
import assert from 'node:assert/strict';
import {fitSpectra,normalizeSpectrum,receiverDefaults,spectrumAxis,spectrumTimes,spectrumRow,waterfall,spectrumCsv} from '../public/rf-spectrum.mjs';
import {normalizeLink,linkCalculator} from '../public/studio-link-budget.mjs';

const settings=normalizeSpectrum({id:'test',centerMHz:2000,spanMHz:4,rbwKHz:1000,units:'dBW'});
const axis=spectrumAxis(settings);
const p={rxMHz:2000,bandwidthMHz:2,frequencyMHz:2000,symbolsMbaud:1,rolloff:0,rxLossDb:10};
const sample={active:true,time:0,powerDbw:-60,noiseDbw:-100,backgroundDbw:-110,dopplerHz:0};
const watts=dbw=>10**(dbw/10);
const dbm=w=>10*Math.log10(w)+30;
test('fit selected signals covers shifted carriers and the primary local signals',()=>{
  const primary={...p,signals:[{frequencyMHz:1996,widthMHz:.5}]};
  const other={service:'passive',frequencyMHz:2002,signalWidthMHz:.01};
  const axes=spectrumAxis({id:'fit',...fitSpectra([primary,other])});
  assert.ok(axes.min<1995.75&&axes.max>2002.10);
  assert.equal(axes.bins,768);
  assert.throws(()=>fitSpectra([]),/receiver/);
  assert.deepEqual(fitSpectra([{...primary,signals:Array(200000).fill(primary.signals[0])},other]),fitSpectra([primary,other]));
});
function near(value,expected,tolerance=1e-10){
  assert.ok(Math.abs(value-expected)<=tolerance*Math.max(Math.abs(expected),1e-15),value+' ≠ '+expected);
}
test('conserves energy across arbitrary RBW, places shifted RF power in the proper bins and sums thermal plus in-band noise',()=>{
  // Four 1 MHz bins with centers 1998.5, 1999.5, 2000.5 and 2001.5.
  // Power at the feeder is 1 µW. After 10 dB attenuation, 100 nW remains.
  const r=spectrumRow(settings,axis,[p],[sample],0);
  near(watts(r.values[0]),5e-11);near(watts(r.values[3]),5e-11);
  near(watts(r.base[1]),5.5e-11);near(watts(r.base[2]),5.5e-11);
  near(r.contributions[0].level,-40);
  near(watts(r.values[1]),5e-8+5.5e-11);near(watts(r.values[2]),5e-8+5.5e-11);
  near(r.integratedDbm,dbm(1e-7+2e-10+1e-11));
  const shift={...sample,dopplerHz:250000};
  const shifted=spectrumRow(settings,axis,[p],[shift],0);
  near(watts(shifted.values[1]),2.5e-8+5.5e-11);
  near(watts(shifted.values[2]),7.5e-8+5.5e-11);
  assert.equal(shifted.peakBin,2);
  for(const rbwKHz of [777,333,13.1,2]){
    const c={...settings,rbwKHz,units:'density'},x=spectrumAxis(c);
    const row=spectrumRow(c,x,[p],[shift],0);
    near(row.integratedDbm,r.integratedDbm);
    near(row.values.reduce((sum,n)=>sum+watts(n-30)*x.width*1e6,0),1e-7+2e-10+1e-11);
  }
});
test('overlapping incident carriers add powers, with a single reference feeder and no duplicate receiver noise',()=>{
  const row=spectrumRow({...settings,filter:'band'},axis,[p,{...p,rxLossDb:99}],[sample,sample],0);
  near(row.integratedDbm,dbm(2e-7+1e-10+1e-11));
  assert.equal(row.count,2);
  assert.deepEqual(row.contributions.map(item=>item.label),[0,1]);
  assert.ok(Number.isNaN(row.values[0])&&Number.isNaN(row.values[3]));
  const missing=spectrumRow(settings,axis,[p,p],[sample,null],0);
  assert.ok(missing.missing&&missing.values.every(Number.isNaN));
});
test('clock boundaries and partial overlap integrate to the independent passband budget on all rows',()=>{
  const x=normalizeLink({rxMHz:2000.13,frequencyMHz:2001.138,bandwidthMHz:1.933,service:'passive',
    signalWidthMHz:.31,rxLossDb:1.275,clock:'transmit',signals:[
      {name:'Test noise',frequencyMHz:1999.1,widthMHz:.51,powerDbw:-86,start:990,end:1990},
      {name:'Out of band',frequencyMHz:2111.1,widthMHz:3,powerDbw:-10}],
    environment:[[1510,0,0,-131]],interferenceDbw:-160,start:100,end:1700});
  const budget=linkCalculator(x),config={...settings,filter:'band',rbwKHz:15.129};
  for(const t of [10,1000,1001,1521,1700,2000,2001,2100]){
    const r={...budget({time:t-11,rangeKm:880,radialKmS:-5,elevation:34}),transmitTime:t-11};
    const row=spectrumRow(config,spectrumAxis(config),[x],[r],t);
    near(row.integratedDbm,r.totalInputDbw+30);
    assert.equal(row.count,Number(r.active)+Number(t>=1001&&t<2001));
  }
});
test('handles narrow signals in high-frequency bins, unavailable samples, exported UTC and local limits',()=>{
  const c=normalizeSpectrum({id:'sample',rows:16,seconds:1.5,spanMHz:.001,centerMHz:999999,rbwKHz:.002});
  const a=spectrumAxis(c),times=spectrumTimes(c,0,2000,1950);
  assert.equal(times[0],500);assert.equal(times.at(-1),2000);
  const q={...p,rxMHz:999999,frequencyMHz:999999,service:'passive',signalWidthMHz:.000001};
  const grid=waterfall(c,a,[q],[t=>t===600?null:{...sample,dopplerHz:37}],times);
  assert.equal(grid.missing,1);assert.equal(grid.data.length,500*16);
  const first=grid.data.slice(0,a.bins);
  assert.equal(first.indexOf(Math.max(...first)),268);
  const csv=spectrumCsv(c,a,grid).trim().split('\r\n');
  assert.equal(csv.length,17);
  assert.equal(csv[2],'1970-01-01T00:00:00.600Z'+','.repeat(a.bins));
  assert.throws(()=>normalizeSpectrum({...c,sources:[c.id]}),/only once/);
  assert.throws(()=>normalizeSpectrum({...c,rows:1000}),/480/);
  assert.throws(()=>normalizeSpectrum({...c,rbwKHz:.0001}),/2,048/);
  assert.throws(()=>normalizeSpectrum({...c,units:'power'}),/display units/);
  for(const bandwidthMHz of [1e-6,.01,1,10000]){
    const d=receiverDefaults('test',{rxMHz:1000,bandwidthMHz});
    assert.equal(spectrumAxis(d).bins,512);
  }
});
