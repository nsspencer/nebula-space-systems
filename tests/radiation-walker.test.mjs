import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {walker,cases} from '../validation/radiation-walker.mjs';
import {rowsFor,trackPeak} from '../public/radiation-plots.mjs';
const refs=JSON.parse(await readFile(new URL('../validation/radiation-walker.json',import.meta.url))).cases;
function close(actual,reference,relative=.001){
  assert.ok(Math.abs(actual-reference)<=relative*reference,`${actual} vs ${reference}`);
}
test('50° Walker and 550 km control distinguish L cutoffs from missing fields and agree with native IRBEM',async()=>{
  for(const name of cases){
    const q=await walker(name),r=refs[name],{stats,history,focus}=q;
    assert.equal(stats.noField,0);
    assert.equal(stats.outsideBoth,r.outsideBoth);
    assert.equal(stats.outsideBothSeconds,r.outsideBoth*60);
    assert.equal(stats.count,1440);
    close(focus.total,r.sphere.total);
    close(focus.electron,r.sphere.electron);
    close(focus.brems,r.sphere.brems,.002);
    assert.ok(Math.abs(focus.proton-r.sphere.proton)<Math.max(3e-9,.001*r.sphere.proton));
    const integrate=(k,test)=>history.reduce((s,b)=>s+(test(b)?b[k]*b.dt:0),0);
    if(name==='LEO'){
      const rate=integrate('proton',b=>b.latitude<0&&b.latitude>-50&&b.longitude>-100&&b.longitude<40);
      close(rate,r.protonInBox,.02);
      assert.ok(rate>.95*focus.proton);
      const peak=trackPeak(q,'proton');
      assert.ok(peak.latitude<0&&peak.longitude>-100&&peak.longitude<40);
    }else{
      assert.ok(stats.minimum>17621&&stats.maximum<17635);
      assert.ok(focus.electron>.99*focus.total);
      close(integrate('electron',b=>b.eShell<5),r.electronBelowL5);
      assert.ok(history.filter(b=>b.eL==null&&b.pL==null).every(b=>b.eShell>12&&b.pShell>11));
      assert.ok(q.warnings.some(w=>w.includes('outside the model tables')));
    }
    if(r.slab){
      for(const g of ['slab','semi'])close((await walker(name,g)).focus.total,r[g].total);
      close((await walker(name,'half')).focus.total,r.sphere.total*.5);
    }
  }
});
test('component-specific peaks and timestamps survive history decimation and export',async()=>{
  const full=await walker('LEO'),small=await walker('LEO','sphere',60,5);
  assert.equal(small.history.length,5);
  for(const k of ['total','electron','proton','brems']){
    const a=trackPeak(full,k),b=trackPeak(small,k);
    assert.equal(a.time,b.time);
    assert.equal(a.peak,b.peak);
    const rows=rowsFor(small,'map',[small],{},k);
    assert.ok(rows.some(r=>r[0]===new Date(a.time).toISOString()&&r[7]===a.peak*3600));
  }
  const q=await walker('A1');
  assert.ok(rowsFor(q,'map',[q],{},'proton').some(r=>r[10]>11&&r[12]==='outside table'));
  assert.equal(trackPeak({history:[{peak:0}]},'total'),null);
});
