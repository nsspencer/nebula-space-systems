// Independent SP3 geometry calculation. Only these nine observed spacecraft
// enter either estimator. This is a geometry test, not a navigation fix.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {guardGraphics} from './guard-graphics.mjs';

const prns=['G03','G08','G09','E02','E04','E05','C38','C39','C40'];
const clock={id:'time',type:'time',unit:'ms'};
const columns=[clock,...['tracked','pdop','tdop'].map(id=>({id,type:'number',unit:'1'}))];
const tolerance=1e-9;
const citation='ESA0MGNFIN_20240690000_01D_05M_ORB.SP3 · nine ITRF states · independent cofactor solution · 5 deg mask at 0 N, 90 E';
function minor(a,i,j){
  return a.filter((_,k)=>k!==i).map(row=>row.filter((_,k)=>k!==j));
}
function det(a){
  return a.length===1?a[0][0]:a[0].reduce((sum,x,j)=>sum+(j%2?-x:x)*det(minor(a,0,j)),0);
}
// Classical adjoint of H' H in local east/north/up coordinates. The browser
// uses an SVD of H itself in ITRF. Both assume a single common clock bias.
function reference(time,positions){
  const gram=Array.from({length:4},()=>[0,0,0,0]);
  let tracked=0;
  for(const [x,y,z] of positions){
    const east=-x,north=z,up=y-6378137;
    if(Math.atan2(up,Math.hypot(east,north))<Math.PI/36)continue;
    const range=Math.hypot(east,north,up),row=[east/range,north/range,up/range,1];
    tracked++;
    for(let i=0;i<4;i++)for(let j=0;j<4;j++)gram[i][j]+=row[i]*row[j];
  }
  assert.ok(tracked>=5);
  const d=det(gram);
  assert.ok(d>1e-6,'Singular reference geometry');
  const q=[0,1,2,3].map(i=>det(minor(gram,i,i))/d);
  return [time,tracked,Math.sqrt(q[0]+q[1]+q[2]),Math.sqrt(q[3])];
}
async function navigationControl(){
  const archive=JSON.parse(await readFile(new URL('../validation/inputs/truth-gnss.json',import.meta.url),'utf8'));
  assert.equal(archive.files[0].sha256,'4b87ff6f39f96832014d0bad9ad5c24587571f77fe4ea56697e0ebcbc1b382dc');
  assert.deepEqual([archive.product,archive.frame,archive.cadenceSeconds,archive.gpsMinusUtcSeconds],
    ['ESA0MGNFIN','ITRF',300,18]);
  const start=Date.UTC(2024,2,9)-18000,observations=[],expected=[];
  for(let i=155;i<203;i++){
    const time=start+i*300000;
    const positions=prns.map(prn=>{
      const [at,...xyz]=archive.objects[prn][i];
      assert.equal(at,time);assert.equal(xyz.length,3);assert.ok(xyz.every(Number.isFinite));
      return xyz;
    });
    observations.push([time,...positions.flat()]);
    expected.push(reference(time,positions));
  }
  const fields=prns.flatMap(prn=>['x','y','z'].map(k=>({id:prn+k,type:'number',unit:'m',frame:'ITRF'})));
  return {input:{version:1,name:'ESA final SP3 positions',time:'time',columns:[clock,...fields],rows:observations},
    control:{version:1,name:'Local ENU cofactor solution',time:'time',columns,rows:expected}};
}
const source=`import numpy as np

def analyze(inputs, parameters):
    # 0 N, 90 E, zero ellipsoid height. One common receiver clock.
    receiver = np.array([0., 6378137., 0.])
    mask = np.sin(np.deg2rad(parameters["maskDeg"]))
    result = []
    for row in inputs["ephemeris"]["rows"]:
        offsets = np.asarray(row[1:], dtype=float).reshape(-1, 3) - receiver
        unit = offsets / np.linalg.norm(offsets, axis=1)[:, None]
        visible = unit[unit[:, 1] >= mask]
        h = np.column_stack((-visible, np.ones(len(visible))))
        _, s, vt = np.linalg.svd(h, full_matrices=False)
        if len(s) < 4 or s[-1] <= 1e-12:
            raise ValueError("Insufficient geometry")
        sigma = np.linalg.norm(vt.T / s, axis=1)
        result.append([row[0], len(visible), float(np.linalg.norm(sigma[:3])), float(sigma[3])])
    return {"geometry": {"rows": result}}`;

async function verify(){
  const {input,control}=await navigationControl();
  const {automationFixture}=await import('./automation-fixture.mjs');
  const {client,page,connect,disconnect,errors,close}=await automationFixture({agentOnly:true});
  let revision,runtime=0;
  const call=async(name,args={})=>{
    const reply=await client.call(name,args);
    assert.ok(reply.ok,name+' '+JSON.stringify(reply.error));revision=reply.revision;
    return reply.data;
  };
  const custom=args=>call('of_custom',args);
  const edit=args=>custom({...args,revision,commit:true});
  const pane=page.locator('#sd-science'),consent=page.locator('.science-consent');
  const click=name=>pane.getByRole('button',{name,exact:true}).click();
  page.on('request',r=>{if(r.url().includes('/science-python/'))runtime++});
  try{
    await connect(['write','run','export'],'live');
    await page.locator('#of-pair [data-hide]').click();
    await call('of_status',{compact:true});
    const start=input.rows[0][0],end=input.rows.at(-1)[0];
    await call('of_new',{revision,start,end,epoch:start,name:'GNSS · multi-system dilution of precision'});
    const capture=(id,dataset)=>edit({mode:'capture',kind:'series',id,dataset});
    const {digest}=(await capture('cofactors',control)).preview;
    await capture('sp3states',input);
    const definition={id:'navigationDop',name:'DOP from final SP3 states',version:1,engine:'python',packages:['numpy'],
      inputs:[{id:'ephemeris',dataset:'sp3states'}],parameters:[{id:'maskDeg',type:'number',value:5,min:0,max:90,unit:'deg'}],
      source,outputs:[{id:'geometry',kind:'series',columns,time:'time'}],
      rules:['tracked','pdop','tdop'].map(column=>({id:'check_'+column,kind:'series',metric:'maxAbs',
        output:'geometry',column,unit:'1',atol:column==='tracked'?0:tolerance,reference:{digest,citation}}))};
    await edit({mode:'define',definition});
    const {id:job}=await custom({mode:'run',id:definition.id});
    assert.equal(await consent.locator('pre').first().textContent(),source);
    assert.equal(runtime,0);
    await consent.getByRole('button',{name:'Allow this run'}).click();
    const status=await call('of_wait',{job,timeoutMs:45000});
    assert.equal(status.state,'complete',JSON.stringify(status.error));
    const result=await call('of_results',{job,count:48});
    assert.equal(result.total,48);assert.equal(result.rows.length,48);
    const maxAbs=[0,0,0,0];
    for(const [i,row] of result.rows.entries()){
      assert.equal(row.length,4);
      for(const [j,value] of row.entries()){
        assert.ok(Number.isFinite(value));
        maxAbs[j]=Math.max(maxAbs[j],Math.abs(value-control.rows[i][j]));
      }
    }
    assert.deepEqual(maxAbs.slice(0,2),[0,0]);
    assert.ok(maxAbs[2]<=tolerance&&maxAbs[3]<=tolerance,JSON.stringify(maxAbs));
    await edit({mode:'retain',job});
    const {assessment}=await custom({mode:'verify',runId:result.summary.runId});
    assert.equal(assessment.validation,'checks-passed',JSON.stringify(assessment.checks));
    assert.equal(assessment.checks.length,3);
    for(const [i,c] of assessment.checks.entries()){
      assert.equal(c.provenance.reference,digest);
      assert.equal(c.origin,'user-reference');
      assert.equal(c.details.valid,48);assert.equal(c.details.coverage,1);
      assert.equal(c.actual,maxAbs[i+1]);
    }
    await disconnect();
    if(await page.locator('#of-pair').isVisible())await page.locator('#of-pair [data-hide]').click();
    const before=runtime;
    await page.locator('[data-science=navigationDop]').click();
    await click('Results');
    await pane.locator('.sci-run table td').first().waitFor();
    await click('Verify saved outputs');
    await pane.getByText(/Verified 3 of 3 checks/).waitFor();
    const event=page.waitForEvent('download');
    await click('Export verification');
    const data=[];
    for await(const chunk of await (await event).createReadStream())data.push(chunk);
    const saved=JSON.parse(Buffer.concat(data).toString('utf8')).assessment;
    assert.equal(saved.runDigest,assessment.runDigest);
    assert.deepEqual(saved.checks,assessment.checks);
    assert.equal(runtime,before);assert.equal(await consent.count(),0);assert.deepEqual(errors,[]);
    const pdop=result.rows.map(r=>r[2]);
    console.log('ESA GNSS sample · SVD vs cofactor',JSON.stringify({epochs:48,prns:prns.length,
      pdop:[Math.min(...pdop),Math.max(...pdop)],maxAbsPdop:maxAbs[2],maxAbsTdop:maxAbs[3],
      countMismatch:maxAbs[1],verifiedAfterDisconnect:true}));
  }catch(error){
    console.error('Navigation',await pane.locator('.sd-notice').allTextContents(),errors.slice(0,3));
    throw error;
  }finally{await close()}
}
guardGraphics(import.meta.url);
await verify();
