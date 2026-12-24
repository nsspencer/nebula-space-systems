// A fresh browser propagation drives a first-order sensor temperature,
// oscillator error integration and a constrained compensation trade.
// Independent answers use archived Orekit light windows and a closed-form
// response to a rectangular heat pulse, never the solver output.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {downloadArtifact} from '../agent-client.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
const {blue:{lighting}}=JSON.parse(await readFile(new URL('../validation/orekit-reference.json',import.meta.url)));
const start=1797379200000,dt=55,n=110,end=start+dt*n*1000;
// Sample on the left edge of each interval. The selected epochs deliberately
// avoid the two short partial-disc windows in this cycle.
const truth=Array.from({length:n+1},(_,i)=>{
  const t=start+i*dt*1000;
  const contains=([a,b])=>a<=t&&t<b;
  assert.equal(lighting.penumbra.some(contains),false);
  return Number(lighting.sunlit.some(contains));
});
const rise=truth.indexOf(1)*dt,set=(1+truth.lastIndexOf(1))*dt;
assert.ok(rise>0&&set>rise&&set<dt*n);
const step=s=>s>0?8*(1-Math.exp(-s/600)):0;
const integral=s=>s>0?8*s-600*step(s):0;
const reference=truth.map((sun,i)=>{
  const t=i*dt;
  return [start+1000*t,sun,step(t-rise)-step(t-set),299792458e-12*(integral(t-rise)-integral(t-set))];
});
const perUnit=reference.at(-1)[3];
const source=`import math
def analyze(inputs, parameters):
    # Excess temperature above the unilluminated equilibrium (K).
    # Each step uses the previous observation over the elapsed interval.
    trace, previous = [], None
    tau, gain = parameters["tau"], parameters["gain"]
    excess, phase = 0.0, 0.0
    for t, sunlight in inputs["solar"]["rows"]:
        if sunlight is None or not 0 <= sunlight <= 1:
            raise ValueError("Missing solar fraction")
        if previous is not None:
            dt = (t - previous) / 1000.0
            if dt <= 0:
                raise ValueError("Non-increasing UTC")
            target = gain * held
            change = (target - excess) * -math.expm1(-dt / tau)
            phase += 1e-12 * (target * dt - tau * change)
            excess += change
        trace.append([t, sunlight, excess, phase * 299792458.0])
        held, previous = sunlight, t
    return {"history": {"rows": trace}, "bias": trace[-1][3]}`;
const {page,client,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
let revision;
const pane=page.locator('#sd-science');
async function call(tool,args){
  const result=await client.call(tool,args);
  assert.ok(result.ok,tool+' '+args.mode+' '+JSON.stringify(result.error));
  revision=result.revision;
  return result.data;
}
const custom=args=>call('of_custom',args);
const edit=args=>custom({...args,commit:true,revision});
async function result(job){
  const status=await call('of_wait',{job,timeoutMs:35000});
  assert.equal(status.state,'complete',JSON.stringify(status.error));
  return call('of_results',{job,count:200});
}
try{
  page.setDefaultTimeout(9000);
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  await call('of_status',{compact:true});
  await call('of_new',{revision,name:'Thermal clock compensation',epoch:start,start,end});
  const {provenance:p}=(await custom({mode:'controls'})).controls.find(c=>c.id==='orekit-blue');
  const satellite='sat:3000000290',request={id:'sunfrac',stepSeconds:dt};
  const commands=[{action:'insert',kind:'vehicle',id:satellite,spec:{kind:'ideal',name:'Laboratory',epoch:start,
    propagator:p.propagator,...p.initialElements}},
    {action:'insert',kind:'component',id:request.id,spec:{name:'Sun fraction',op:'illumination',refs:{satellite}}}];
  await call('of_commands',{mode:'commit',revision,document:{version:1,commands}});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Performance.enable',{timeDomain:'threadTicks'});
  async function mark(){
    const {metrics}=await cdp.send('Performance.getMetrics');
    return {wall:performance.now(),cpu:1000*metrics.find(m=>m.name==='TaskDuration').value};
  }
  const started=await mark();
  const solar=await result((await call('of_run',{request})).id);
  const propagated=await mark();
  const {columns,time}=solar.summary.table;
  console.log('Solar samples',solar.total,columns.map(c=>[c.id,c.type,c.unit]),solar.rows[0]);
  assert.equal(solar.total,n+1);
  assert.equal(columns.length,2);
  const history=[{id:'utc',type:'time',unit:'ms'},{id:'sun',unit:'1'},{id:'delta',unit:'K'},{id:'range',unit:'m'}];
  const model={id:'oscillator',version:1,name:'Thermal drift',engine:'python',source,
    inputs:[{id:'solar',request,columns:[time,columns[1].id]}],
    parameters:[{id:'tau',unit:'s',value:600,min:1},{id:'gain',unit:'K',value:8,min:0}],
    outputs:[{id:'history',kind:'series',time:'utc',columns:history},
      {id:'bias',kind:'scalar',columns:[{id:'range',unit:'m'}]}],
    checks:[{output:'history',column:'delta',row:70,expected:reference[70][2],atol:1e-8},
      {output:'bias',column:'range',expected:perUnit,atol:1e-8}]};
  const trim={$ref:'parameters.trim'};
  const study={mode:'grid',diagnostics:true,variables:[{id:'trim',values:[0,1,2,3,4,5,6]}],
    functions:{bias:{params:['x','trim'],formula:'abs(5-trim)*x'},cost:{params:['x'],formula:'0.125*x'}},
    objective:{unit:'m',direction:'min',expression:{$call:'bias',args:[{$ref:'outputs.raw.range'},trim]}},
    constraints:[{unit:'W',max:.41,expression:{$call:'cost',args:[trim]}}]};
  const design={id:'trimStudy',version:1,name:'Oscillator trim selection',engine:'transform',
    inputs:[{id:'sample',analysis:model.id,output:'bias'}],parameters:[{id:'trim',type:'integer',min:0,max:6,value:0,unit:'1'}],
    spec:{version:1},failurePolicy:'block',defaults:{study},outputs:[{id:'raw',columns:[{id:'range',unit:'m'}]}]};
  const edits=[model,design].map(definition=>({mode:'define',definition}));
  await edit({mode:'batch',edits});
  const {id:job}=await custom({mode:'run',id:model.id});
  const consent=page.locator('.science-consent');
  await consent.waitFor().catch(async e=>{console.error(await call('of_job',{job}));throw e});
  const beforeRun=await mark();
  await consent.getByRole('button',{name:'Allow this run'}).click();
  const output=await result(job);
  const calculated=await mark();
  const max=[0,0,0,0];
  assert.equal(output.rows.length,n+1);
  for(const [i,row] of output.rows.entries())for(let k=0;k<4;k++)max[k]=Math.max(max[k],Math.abs(row[k]-reference[i][k]));
  console.log('UTC/ms, sunlight, temperature/K, pseudorange/m max differences',max);
  assert.ok(max[0]===0&&max[1]===0&&max[2]<1e-8&&max[3]<1e-8);
  await edit({mode:'retain',job});
  const beforeDesign=await mark();
  const {id:trade}=await custom({mode:'run',id:design.id,useDefaultStudy:true});
  const scored=await result(trade);
  const afterDesign=await mark();
  for(const [stage,a,b] of [['Orbit',started,propagated],['Python',beforeRun,calculated],['Grid',beforeDesign,afterDesign]]){
    console.log(stage,'ms elapsed',Math.round(b.wall-a.wall),'renderer main task CPU ms',Math.round(b.cpu-a.cpu));
  }
  await cdp.detach();
  assert.equal(scored.total,7);
  const {preview:{runs}}=await edit({mode:'retain',job:trade});
  const {best,feasible}=runs.at(-1);
  assert.equal(feasible,4);
  assert.equal(best.parameters.trim,3);
  assert.ok(Math.abs(best.value-2*perUnit)<1e-8);
  assert.equal(await consent.count(),0);
  const error= Math.max(...scored.rows.map((row,i)=>Math.abs(row[2]-Math.abs(5-i)*perUnit)));
  assert.ok(error<1e-8);
  console.log(JSON.stringify({rise,set,perUnit,best,feasible,error}));
  const artifact=await call('of_portable',{action:'pack',revision,private:true});
  assert.equal(artifact.manifest.scope,'full');
  assert.equal(artifact.manifest.locations,0);
  const chunks=[];
  await downloadArtifact(client,artifact,chunk=>chunks.push(chunk));
  await call('of_transfer',{action:'drop',transfer:artifact.transfer});
  await mkdir('output/agent-platform',{recursive:true});
  await writeFile('output/agent-platform/Thermal-clock-compensation.ofp',Buffer.concat(chunks));
  console.log('Portable case',artifact.bytes,artifact.sha256);
  await disconnect();
  if(await page.locator('#of-pair').isVisible())await page.locator('#of-pair [data-hide]').click();
  await page.locator('[data-science=trimStudy]').click();
  await pane.getByRole('button',{name:'Results',exact:true}).click();
  await pane.getByText(/4 feasible cases.*Best objective.*trim.*3/).waitFor();
  await pane.getByRole('button',{name:'Definition',exact:true}).click();
  const summary=pane.locator('summary').filter({hasText:'Trade & uncertainty studies'});
  if(await summary.locator('..').getAttribute('open')===null)await summary.click();
  await pane.getByRole('button',{name:'Design study',exact:true}).click();
  const limit=pane.locator('input[name="Constraint 1 upper bound"]');
  assert.equal(Number(await limit.inputValue()),.41);
  await limit.fill('0.26');await limit.press('Tab');
  await pane.getByRole('button',{name:'Save & run study',exact:true}).click();
  await pane.locator('.sd-notice').filter({hasText:'Retained'}).waitFor();
  await pane.getByText(/3 feasible cases.*Best objective.*26\.081.*trim.*2/).waitFor();
  assert.equal(await consent.count(),0);
  assert.deepEqual(errors,[]);
  console.log('Analyst rerun passed with saved thermal evidence after disconnect.');
}catch(e){
  console.error((await pane.locator('.sd-notice').allTextContents()).slice(-2),errors.slice(0,2));
  throw e;
}finally{await close()}
