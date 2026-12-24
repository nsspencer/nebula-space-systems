import assert from 'node:assert/strict';
import {guardGraphics} from './guard-graphics.mjs';
import {automationFixture} from './automation-fixture.mjs';
import {pythonSource} from '../public/science-modules.mjs';
guardGraphics(import.meta.url);

const {page,client,connect,errors,close}=await automationFixture({agentOnly:true});
let revision,downloads=0;
page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/science-python/'))downloads++});
async function call(name,args){
  const reply=await client.call(name,args);
  assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));
  revision=reply.revision;
  return reply.data;
}
const custom=args=>call('of_custom',args);
const dialog=page.locator('.science-consent');
const definition={
  version:1,id:'calibration',name:'Module calibration',engine:'python',packages:[],vectorBatch:2,
  parameters:[{id:'current',value:3,unit:'A'}],
  outputs:[{id:'power',kind:'scalar',columns:[{id:'loss',unit:'W'}]}],
  source:`from __future__ import annotations
from nebula_package.calibration import losses
import nebula_package
assert nebula_package.__version__ == '1.0.0'
assert nebula_package.__package_id__ == 'meter'
def analyze(inputs, parameters):
    return {"power": losses(parameters["current"])}
`,
  library:{id:'meter',version:'1.0.0',documentation:'Synthetic calibration',examples:[],tests:[],references:[],templates:[],
    modules:[
      {id:'gain',source:`from __future__ import annotations
# Keep the Unicode string and slash literal in the reviewed module.
label = "Ω\\n"
def scale(value: float):
    assert label == "Ω" + chr(10)
    return 2 * value
`},
      {id:'calibration',source:`from .gain import scale
import nebula_package.gain as same
assert same.scale is scale
calls = 0
def losses(values):
    global calls
    calls += 1
    assert calls == 1
    return [scale(i)**2 for i in values]
`},
      {id:'unused',source:'raise RuntimeError("An unimported module executed")'}
    ]}
};
const study={mode:'grid',variables:[{id:'current',values:[1,2,3]}],objective:{output:'power',column:'loss',direction:'min'}};

try{
  await connect(['write','run','export'],'live');
  await page.locator('#of-pair [data-hide]').click();
  const example=(await call('of_catalog',{section:'examples'})).rows.find(x=>x.title==='Look angle report');
  await call('of_new',{...example.scenario,name:'Embedded modules',revision});
  const packaged=(await custom({mode:'package',definition})).package;
  assert.equal(packaged.compatible,true);
  const locked=packaged.definition,old=structuredClone(locked);
  assert.ok(locked.library.lock.python);
  old.library.lock.python='3.0.0';
  const mismatch=(await custom({mode:'package',definition:old})).package;
  assert.equal(mismatch.compatible,false);
  assert.ok(mismatch.warning);
  const rejected=await client.call('of_custom',{mode:'validate',definition:old});
  assert.equal(rejected.error?.code,'ENVIRONMENT_MISMATCH');
  await custom({mode:'define',definition:locked,revision,commit:true});
  assert.ok((await custom({mode:'estimate',id:locked.id,study})).estimate.moduleBytes>0);
  const run=()=>custom({mode:'run',id:locked.id,study});
  async function answer(allow){
    const job=await run();
    await dialog.waitFor({state:'visible',timeout:8000});
    assert.equal(downloads,0);
    const sources=await dialog.locator('pre').allTextContents();
    assert.ok(sources.includes(locked.source));
    for(const module of locked.library.modules)assert.ok(sources.includes(module.source));
    assert.ok(sources.includes(pythonSource(locked)));
    await dialog.getByRole('button',{name:allow?'Allow this run':'Decline'}).click();
    const done=await call('of_wait',{job:job.id,timeoutMs:35000});
    if(!allow){assert.equal(done.error?.code,'DENIED');return}
    assert.equal(done.state,'complete',JSON.stringify(done.error));
    return call('of_results',{job:job.id});
  }
  await answer(false);
  const result=await answer(true);
  assert.deepEqual(result.rows.map(r=>r[2]),[4,16,36]);
  assert.ok(downloads>0);
  assert.equal(await page.locator('iframe[src="/science-python-frame"]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Locked Python package, full source review, decline before download, relative and cached imports, isolated groups and lazy modules passed.');
}finally{await close()}
