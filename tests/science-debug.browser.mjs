import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
let revision;
async function call(name,args){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
const dialog=page.locator('.science-consent');
const base={version:1,id:'debugExample',name:'Debugger example',engine:'python',
  parameters:[{id:'gain',value:3}],outputs:[{id:'answer',kind:'scalar',columns:[{id:'value',unit:'1'}]}]};
async function inspect(definition,debug={},allow=true){
  const job=await custom({mode:'debug',definition,debug});
  await dialog.waitFor({state:'visible',timeout:8000});
  const source=await dialog.locator('pre').first().textContent();
  assert.ok(source.includes('Temporary executable debug trace'));
  if(debug.through)assert.ok(!source.includes('HIDDEN_CELL'));
  await dialog.getByRole('button',{name:allow?'Allow this run':'Decline'}).click();
  const done=await call('of_wait',{job:job.id,timeoutMs:35000});
  if(!allow){assert.equal(done.error?.code,'DENIED');return}
  assert.equal(done.state,'complete',JSON.stringify(done.error));
  const result=await call('of_results',{job:job.id});
  assert.deepEqual(result.summary.table.columns.map(c=>c.id),['line','event','name','variables','message','file']);
  return result.rows.map(([line,event,name,raw,message,file])=>({line,event,name,vars:JSON.parse(raw),message,file}));
}

try{
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Sandbox debugger',revision});
  const start=revision;
  const array={...base,packages:['numpy'],source:`import numpy as np
class Opaque:
    def __repr__(self):
        raise AssertionError("Debug inspected a user formatter")
def analyze(inputs, parameters):
    arr = np.arange(12).reshape((3,4)).T
    value = Opaque()
    note = "Ω"
    total = int(arr.sum())
    return {"answer": total}`};
  const options={breakpoints:[9],watches:['arr','value','note','total'],offset:2,count:3};
  await inspect(array,options,false);
  const normal=await inspect(array,options);
  const stop=normal.find(r=>r.event==='breakpoint');
  assert.equal(stop?.line,9);
  assert.equal(stop.name,'analyze');
  assert.deepEqual(stop.vars.arr.shape,[4,3]);
  assert.deepEqual(stop.vars.arr.values,[8,1,5]);
  assert.deepEqual(stop.vars.value,{type:'opaque'});
  assert.equal(stop.vars.note,'Ω');
  assert.equal('total' in stop.vars,false);
  assert.equal(normal.at(-1).event,'complete');
  assert.equal(normal.at(-1).vars.total,66);
  assert.ok(normal.every(r=>r.file==='<analysis>'));
  const prefix=await inspect({...base,source:`x = parameters["gain"]
y = 2*x + len(inputs)
def analyze(inputs, parameters):
    raise ValueError("automatic call")
raise ValueError("HIDDEN_CELL")`},{through:4,watches:['y']});
  assert.equal(prefix.at(-1).event,'complete');
  assert.deepEqual(prefix.at(-1).vars,{y:6});
  assert.equal(prefix.at(-1).line,4);
  const syntax=await inspect({...base,source:'x = 1\ny = )'});
  assert.equal(syntax.at(-1).line,2);
  assert.equal(syntax.at(-1).event,'error');
  assert.match(syntax.at(-1).message,/SyntaxError/);
  const packaged=await custom({mode:'package',definition:{...base,
    source:'from nebula_package.gain import scale\ndef analyze(inputs, parameters): return {"answer": scale(parameters["gain"])}',
    library:{id:'test',version:'1.0.0',documentation:'Failing diagnostic case',examples:[],tests:[],templates:[],references:[],
      modules:[{id:'gain',source:'def scale(x):\n    denominator=0\n    return x / denominator'}]}}});
  const failure=(await inspect(packaged.package.definition,{watches:['x','denominator']})).at(-1);
  assert.equal(failure.event,'error');
  assert.equal(failure.file,'nebula_package/gain.py');
  assert.equal(failure.name,'scale');
  assert.equal(failure.line,3);
  assert.match(failure.message,/ZeroDivisionError/);
  assert.deepEqual(failure.vars,{x:3,denominator:0});
  const limit=await inspect({...base,source:'for i in range(25):\n    x=i*i'},{maxEvents:3});
  assert.equal(limit.length,3);
  assert.equal(limit.at(-1).event,'truncated');
  const state=await custom({mode:'list'});
  assert.deepEqual(state.runs,[]);
  assert.deepEqual(state.definitions,[]);
  assert.equal(start,revision);
  assert.equal(await page.locator('iframe[src="/science-python-frame"]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Approved Python debugger. Breakpoint location and noncontiguous ndarray slice, prefix, diagnostics, maxEvents and ephemeral project checks passed.');
}finally{await close()}
