// Package the Studio exports. Do all reconciliation and chart work in an offline browser.
import {chromium} from 'playwright-core';
import {annualExampleForName} from '../public/meridian-examples.mjs';
import {existsSync} from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const preview=process.argv.includes('--preview'),auditOnly=process.argv.includes('--audit');
const root='output/Meridian-Year';
const target=preview?'.orbital-cache/engineering/review-preview':root;
const read=name=>readFile(join(root,name+'.json'),'utf8');
const json=async name=>JSON.parse(await read(name));
const save=(name,v)=>writeFile(join(target,name),v);
const cases=[
  ['annual','validation','22 shared','Shared service, 10% booking competition, a two-body navigation filter and no feedback corrections.'],
  ['reserved','validate-reserved','22 reserved','Exclusive service, 1 s warmup, 4 s setup, J2 filter and six-hour orbit checks. Both 22-site cases use nominal horizon masks.'],
  ['array-year','validate-array','17 terrain','Seventeen reserved sites with terrain profiles, a 19° positive tracking limit and 0.55 kg of propellant.'],
  ['array-design','validate-design','17 adverse','Seventeen sites with terrain, a 30° positive array tracking limit and 0.72 kg of propellant. Shorter modeled uptime, longer repairs and a 12 m/s wind limit.'],
  ['array-small','validate-small','13 adverse','The same adverse conditions and spacecraft with four fewer locations. This tests how much resilience the extra stations provide.']
];
if(preview)cases.push(['short','projection-smoke','Test only','One day for report testing.']);
await mkdir(target,{recursive:true});
const executablePath=[process.env.CHROME_PATH,join(process.env.ProgramFiles??'','Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)']??'','Microsoft/Edge/Application/msedge.exe'),'/usr/bin/chromium'].find(x=>x&&existsSync(x));
const browser=await chromium.launch({executablePath});
try{
  const page=await browser.newPage({viewport:{width:1420,height:980}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.context().setOffline(true);
  const flights=[],audits={};
  for(const [key,source,title,description] of cases){
    if((preview||auditOnly)&&!existsSync(join(root,key,'transfers.json')))continue;
    const {flight:f}=await json(key+'/flight');
    const {metrics:m,operationsReport:{daily,months},review:{requirements,decision,manifest}}=f;
    const epoch=f.inputs.context.epoch,delay=f.inputs.operations.network.groundProcessingS;
    const audit=await page.evaluate(({products,transfers,m,daily,months,epoch,delay})=>{
      const check=(condition,msg)=>{if(!condition)throw Error(msg);};
      const match=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-6;
      const rows=JSON.parse(products),tx=JSON.parse(transfers),losses={},arrivals=new Map();
      check(rows.length===m.requested&&m.unresolvedProducts===0,'Requests or resolution');
      check(delay===45,'Ground delay');
      for(const t of tx){
        check(t.id>=1&&t.id<=rows.length&&t.tS<=t.endS&&t.endS<=t.arrivalS&&t.mb>0,'Transfer '+t.id);
        const a=arrivals.get(t.id)??{sent:0,last:0};
        a.sent+=t.mb;a.last=Math.max(a.last,t.arrivalS);arrivals.set(t.id,a);
      }
      const counts=()=>({captured:0,requested:0,delivered:0});
      const all=counts(),dayCauses=daily.map(()=>({})),byDay=daily.map(counts),byMonth=new Map(months.map(x=>[x.month,counts()]));
      let received=0,mb=0;
      rows.forEach((r,i)=>{
        const name='Product '+r.id+' ';
        check(r.id===i+1&&match(r.deadlineS-r.requestedS,2400),name+'ID or deadline');
        const sent=arrivals.get(r.id);
        check(match(sent?.sent??0,r.sentMB),name+'sent volume');
        mb+=sent?.sent??0;
        const captured=r.captureS!=null;
        if(r.receiptS!=null){
          check(sent&&captured&&match(sent.last+delay,r.receiptS)&&match(r.remainingMB,0),name+'receipt');
          received++;
        }
        const timely=r.receiptS!=null&&r.receiptS<=r.deadlineS+1e-8;
        check((r.status==='delivered')===timely,name+'status');
        if(!timely){const k=r.reason||r.status;losses[k]=(losses[k]??0)+1;}
        const d=Math.floor(r.requestedS/86400),mon=new Date(epoch+1000*r.requestedS).toISOString().slice(0,7);
        if(!timely){const k=r.reason||r.status;dayCauses[d][k]=(dayCauses[d][k]??0)+1;}
        for(const out of [all,byDay[d],byMonth.get(mon)]){
          check(out,name+'calendar');out.requested++;out.delivered+=Number(timely);out.captured+=Number(captured);
        }
      });
      function reconcile(ours,theirs){
        for(const k of Object.keys(ours))check(ours[k]===theirs[k],k+' '+ours[k]+' vs '+theirs[k]);
        if(ours.requested)check(match(100*ours.delivered/ours.requested,theirs.onTimePct),'Delivery rate');
      }
      reconcile(all,m);
      daily.forEach((r,i)=>{check(Date.parse(r.startUtc)===epoch+86400000*i,'Day boundary');reconcile(byDay[i],r);});
      months.forEach(r=>reconcile(byMonth.get(r.month),r));
      const worst=arr=>Math.min(...arr.filter(x=>x.requested).map(x=>100*x.delivered/x.requested));
      check(match(worst(byDay),m.worstDayPct)&&match(worst([...byMonth.values()]),m.worstMonthPct),'Extrema');
      check(match(mb,m.sentMB)&&m.missed===all.requested-all.delivered,'Totals');
      return {...all,received,transfers:tx.length,mb,days:daily.length,months:months.length,losses,dayCauses,verified:true};
    },{products:await read(key+'/products'),transfers:await read(key+'/transfers'),m,daily,months,epoch,delay});
    const {dayCauses,...totals}=audit;
    console.log(key,totals);
    if(key!=='short')assert.equal(daily.filter(x=>x.requested>0).length,365);
    audits[key]={...totals,metricSha256:manifest.metricSha256};
    if(auditOnly||(preview&&!existsSync(join(root,source,'life.json'))))continue;
    const life=await json(source+'/life');
    assert.equal(manifest.metricSha256,life.source.metricSha256);
    const {summary:[summary],failures}=life.results;
    assert.equal(summary.sourceRequested,m.requested);assert.equal(summary.sourceDelivered,m.delivered);
    assert.equal(summary.draws,2048);
    flights.push({key,example:annualExampleForName("Meridian · "+key),title,description,metrics:m,daily,months,requirements,decision,life:summary,failures,dayCauses,losses:audit.losses});
  }
  if(!auditOnly){
    const outlook=await json(preview?'projection-smoke/life':'outlook/life');
    if(!preview){
      assert.equal(outlook.source.metricSha256,audits['array-design'].metricSha256);
      assert.equal(outlook.results.summary[0].draws,1024);
      assert.equal(flights.length,5);
    }
    const follow=[];
    for(const [name,draws,sites] of [['reliability',8192,17],['confirm',16384,17],['confirm-small',16384,13]]){
      const run=await json(name+'/life');
      assert.equal(run.source.metricSha256,audits[sites===17?'array-design':'array-small'].metricSha256);
      assert.equal(run.results.summary[0].draws,draws);
      follow.push(...run.results.designs.map(r=>({...r,sites,parts:run.settings.spareParts,seed:run.settings.seed})));
    }
    const studies={sweep:await json('trade/trials'),network:await json('screen/comparison'),array:await json('array-trade/trials'),verify:await json('array-verify/trials')};
    const payload=JSON.stringify({flights,studies,follow,outlook:{summary:outlook.results.summary,designs:outlook.results.designs}}).replaceAll('<','\\u003c');
    const template=await readFile('validation/meridian-year-report.html','utf8');
    const script=await readFile('validation/meridian-year-report.js','utf8');
    const html=template.replace('__YEAR_REVIEW__',()=>payload).replace('__YEAR_SCRIPT__',()=>script);
    await save('audit.json',JSON.stringify(audits,null,2));
    await save('Meridian-Year.html',html);
    await page.goto(pathToFileURL(resolve(target,'Meridian-Year.html')).href);
    assert.deepEqual(errors,[]);
    const tabs=page.locator('#tabs button');
    assert.equal(await tabs.count(),flights.length);
    await page.screenshot({path:join(target,'report.png')});
    for(const b of await tabs.all()){
      await b.click();await page.locator('#low').click();
      assert.equal(await b.getAttribute('aria-pressed'),'true');
      assert.ok((await page.locator('#dayReasons').innerText()).length);
      if(await page.isEnabled('#nextMiss')){
        await page.click('#nextMiss');
        assert.match(await page.locator('#dayReasons').innerText(),/additional/);
      }
      if(!preview)assert.ok((await page.locator('#selectedLink').getAttribute('href')).includes('studio=meridian-year'));
      assert.ok(await page.locator('#plot').evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x)));
    }
    if(!preview)await tabs.nth(3).click();
    for(const key of Object.keys(studies)){
      await page.selectOption('#study',key);
      assert.equal(await page.locator('#cases tbody tr').count(),studies[key].length);
    }
    await page.locator('#risk summary').click();
    for(const k of ['saveFlights','saveDays','saveMonths','saveCases','saveFollow','saveFive']){
      const [download]=await Promise.all([page.waitForEvent('download'),page.click('#'+k)]);
      await download.saveAs(join(target,download.suggestedFilename()));
    }
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:join(target,'mobile.png')});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.deepEqual(errors,[]);
    console.log('All tabs, studies, plot, mobile width and downloads passed.');
  }
}finally{await browser.close();}
