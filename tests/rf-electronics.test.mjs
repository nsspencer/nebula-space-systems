import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeElectronics,receiverModel,shapeFor,transmittedFraction} from '../public/rf-electronics.mjs';
import {linkCalculator,normalizeLink,signalWidth} from '../public/studio-link-budget.mjs';
import {spectrumRow,normalizeSpectrum,spectrumAxis,spectrumReaders} from '../public/rf-spectrum.mjs';
import {runRFStudy} from '../public/rf-study.mjs';

const db=w=>10*Math.log10(w),lin=x=>10**(x/10);
const near=(measured,target,limit=1e-8)=>assert.ok(Number.isFinite(measured)&&Math.abs(measured-target)<=limit,
  measured+' versus '+target+' within '+limit);
const profile={frequencyMHz:2200,rxMHz:2200,service:'passive',signalWidthMHz:.08,txPowerW:1,
  txGainDbi:10,rxGainDbi:20,bandwidthMHz:.15,rxLossDb:.6,minSnrDb:4,noiseK:175,noiseModel:'figure'};
const state={time:6000,rangeKm:580,elevation:70,radialKmS:-2.6};
const get=(electronics={},g={},p={})=>linkCalculator({...profile,...p,electronics})({...state,...g});

test('shared transmit width stays fixed across measurement, decode and spectrum views',()=>{
  const p=normalizeLink({...profile,emissionMode:'data',symbolsMbaud:.25,rolloff:.2});
  const q=normalizeLink({...p,service:'data'});
  near(signalWidth(p),.3);
  near(signalWidth(q),.3);
  near(signalWidth(normalizeLink({...q,emissionMode:'passive'})),.08);
  const r=linkCalculator(p)(state);
  near(r.overlap,.5);
  near(linkCalculator(q)(state).passbandDbw,r.passbandDbw);
  const config=normalizeSpectrum({id:'fixed',centerMHz:2200,spanMHz:1,rbwKHz:10,filter:'band'});
  const view=spectrumRow(config,spectrumAxis(config),[p],[r],state.time);
  near(view.integratedDbm,r.totalInputDbw+30);
  near(view.contributions[0].widthMHz,.3);
  assert.throws(()=>normalizeLink({...q,emissionMode:'x'}),/emission mode/);
});

test('finite power masks and matched filtering integrate exact triangle products and analytic bandwidths',()=>{
  const mask=shapeFor({model:'table',points:[[-100,-10],[0,0],[100,-10]]},.02);
  near(mask.area,.11);
  near(transmittedFraction(mask,mask,0),.2*(1+.1+.01)/(3*.11));
  near(transmittedFraction(mask,null,0,-.05,.05),.0775/.11);
  near(transmittedFraction(mask,mask,.25),0);
  const bw=.15;
  for(const order of [2,4,8,16]){
    const real=shapeFor({model:'butterworth',order},bw);
    const u=Math.PI/(2*order);
    near(real.area/bw,u/Math.sin(u),.0002);
  }
  near(shapeFor({model:'cosine',rolloff:.5},bw).area,bw/1.5);
  near(shapeFor({model:'gaussian'},bw).area/bw,Math.sqrt(Math.PI/(4*Math.log(2))),1e-9);
});

test('a blocked shared carrier stays absent even when another path is selected as an overlay',()=>{
  const interferers=[{id:'b',signalId:'one'}];
  const paths=[{id:'a',interferers},{id:'b'},{id:'c'},{id:'d',interferers}];
  const profiles=[profile,profile,{...profile,rfSignalId:'one'},profile];
  const seen=[];
  const readers=spectrumReaders(paths,profiles,(p,path)=>{
    seen.push([path.id,path.interferers?.length??0]);
    return ()=>({active:true});
  });
  assert.deepEqual(seen,[['a',1],['d',0]]);
  assert.deepEqual(readers.map(r=>r().active),[true,false,false,true]);
});

test('filtered spectra conserve RF power for arbitrary masks, shifts, ADC noise and external carriers',()=>{
  const other={id:'quartz',name:'Quartz',frequencyMHz:2200.112,widthMHz:.084,powerDbw:-105,
    source:{model:'gaussian'},signalId:'shared'};
  const mask=[[-90,-60],[-45,-4],[5,-2],[40,0],[90,-55]];
  const config=normalizeSpectrum({id:'a',centerMHz:2200,spanMHz:10,rbwKHz:18.91,filter:'band',units:'dBW',sources:['quartz']});
  for(const source of ['rect','gaussian','cosine','table'])for(const filter of ['rect','gaussian','cosine','butterworth','table']){
    const p=normalizeLink({...profile,signals:[{name:'Local',frequencyMHz:2199.935,widthMHz:.055,powerDbw:-106}],
      electronics:{source:{model:source,points:mask,offsetHz:-40,driftHzS:11,epochMs:1000},filter:{model:filter,points:mask},
      receiver:{adcBits:14,sampleRateMHz:40,fullScaleDbw:-10},relay:{mode:'analog',upstreamCnrDb:15}}});
    const remote={...p,rfSignalId:'shared'};
    const sample=linkCalculator(p)({...state,carriers:[other,other]});
    assert.equal(sample.carriers.length,2);
    const local=sample.carriers.find(x=>x.local);
    near(local.inputDbw,-106-p.rxLossDb);
    near(linkCalculator(p)({...state,carriers:sample.carriers}).totalInputDbw,sample.totalInputDbw);
    near(sample.frequencyErrorHz,15);
    const row=spectrumRow(config,spectrumAxis(config),[p,remote],[sample,{...sample,powerDbw:90}],6000);
    near(row.integratedDbm,sample.totalInputDbw+30,2e-8);
    const clean=spectrumRow({...config,sources:[]},spectrumAxis(config),[p],[sample],6000);
    assert.deepEqual(row.values,clean.values);
    near(row.contributions.find(v=>v.label===0).level,sample.passbandDbw+30);
  }
});

test('uncertainty replay counts local signals only once and splits at shared emitter edges',()=>{
  for(const clock of ['receive','transmit']){
    const shift=clock==='transmit'?3:0;
    const p=normalizeLink({...profile,clock,signals:[{name:'Local',frequencyMHz:2200,widthMHz:.02,powerDbw:-115}]});
    const budget=linkCalculator(p),sample=budget(state);
    const target=sample.sinrDb-.25;
    const run=linkCalculator({...p,minSnrDb:target});
    const other={name:'Shared',id:'s',frequencyMHz:2200,widthMHz:.02,powerDbw:-50};
    const read=time=>{
      const receiveTime=time+shift,carriers=receiveTime>=5200&&receiveTime<5300?[other]:[];
      return {...run({...state,time,carriers}),receiveTime,delayS:shift/1000,radialKmS:state.radialKmS};
    };
    const path={id:'a',profile:{...p,minSnrDb:target},interferers:[{profile:{start:5200,end:5300}}]};
    const result=runRFStudy(path,{id:'a',start:5000,end:7000,step:2,draws:2,noiseSigma:0,signalSigma:0},read);
    near(result.rows[0].nominal.seconds,1.9);
    near(result.rows[0].p50,1.9);
  }
});

test('receiver cascade, gain compression, digitization and calibration follow their reference planes',()=>{
  const p=normalizeLink({...profile,electronics:{receiver:{stages:[[20,1],[-3,3],[15,4]]}}});
  const hw=receiverModel(p);
  near(hw.gain,32);
  near(hw.nf,db(lin(1)+(lin(3)-1)/100+(lin(4)-1)/lin(17)));
  const a=linkCalculator(p)(state),L=lin(profile.rxLossDb);
  near(a.noiseK,profile.noiseK/L+290*(1-1/L)+290*(lin(hw.nf)-1));
  near(a.outputDbw,a.passbandDbw+32);
  const cal=[[2100,30,1],[2300,20,4]];
  const b=get({receiver:{calibration:cal}});
  near(b.effectiveGainDb,25);assert.equal(b.calibrationClamped,false);
  assert.equal(get({receiver:{calibration:cal}},{},{rxMHz:2600}).calibrationClamped,true);
  const compressed=get({receiver:{p1dBDbw:b.filteredDbw,calibration:cal}});
  near(compressed.compressionDb,1);
  const curve=get({receiver:{curve:[[b.filteredDbw-10,1],[b.filteredDbw+10,3]],calibration:cal}});
  near(curve.compressionDb,2);
  const agc=get({receiver:{agcTargetDbw:-120,adcBits:12,sampleRateMHz:.3,fullScaleDbw:-50}},{},{gainDb:20});
  near(agc.effectiveGainDb+agc.filteredDbw,-120);
  near(agc.adcNoiseDbw,-50-agc.effectiveGainDb-db(1.5*2**24)-db(2));
  assert.ok(agc.sinrDb<b.sinrDb);
  const clip=get({receiver:{adcBits:12,fullScaleDbw:-190}});
  assert.equal(clip.reason,'Receiver saturation');
});

test('adjacent input can compress an exposed front end while an isolated channel stays clear',()=>{
  const carrier={id:'test',name:'Test',frequencyMHz:2200.5,widthMHz:.1,powerDbw:-38};
  const front=get({receiver:{prefilter:true}},{carriers:[carrier]},{overloadDbw:-50});
  const channel=get({receiver:{prefilter:false}},{carriers:[carrier]},{overloadDbw:-50});
  assert.equal(front.carriers[0].filteredDbw,null);
  assert.equal(front.reason,'Receiver saturation');
  assert.equal(channel.qualified,1);
  near(channel.totalInputDbw,front.totalInputDbw);
  assert.ok(channel.filteredDbw<front.frontEndDbw);
  const equivalent=get({filter:{model:'butterworth',order:2}},{carriers:[carrier]});
  assert.ok(equivalent.carriers[0].filteredDbw<carrier.powerDbw);
  assert.equal(equivalent.qualified,0);
});

test('BER tables, packet success and relay behavior distinguish gross rate and usable data',()=>{
  const data={service:'data',symbolsMbaud:.04,waveform:'QPSK 1/4'};
  const quality={packetBits:32,ber:[[-200,.001],[200,.001]]};
  const direct=get({quality},{},data),per=1-.999**32;
  near(direct.bitErrorRate,.001);near(direct.packetErrorRate,per);
  assert.ok(direct.rateMbps>0);
  near(direct.goodputMbps,direct.rateMbps*(1-per));
  const gate=get({quality:{...quality,maxPer:.001}},{},data);
  assert.equal(gate.reason,'Packet error limit');near(gate.goodputMbps,0);
  const relay={mode:'regenerative',upstreamPer:.1,upstreamMbps:.01};
  const reg=get({quality,relay},{},data);
  near(reg.goodputMbps,.01*(1-per)*.9);
  const linked=get({quality,relay},{upstream:{qualified:1,rateMbps:.005,packetErrorRate:.25}},data);
  near(linked.goodputMbps,.005*(1-per)*.75);
  assert.equal(get({quality,relay},{upstream:{qualified:0}},data).qualified,0);
  const analog=get({relay:{mode:'analog',upstreamCnrDb:15}},{},data);
  near(analog.sinrDb,-db(lin(-direct.sinrDb)+lin(-15)));
  assert.equal(get({quality}).packetErrorRate,null);
});

test('invalid calibration tables or impossible operating points fail explicitly',()=>{
  assert.throws(()=>normalizeElectronics({source:{model:'table',points:[[1,2]]}}),/two rows/);
  assert.throws(()=>normalizeElectronics({source:{driftHzS:2}}),/epoch/);
  assert.throws(()=>normalizeElectronics({filter:{model:'gaussian',order:2.5}}),/integer/);
  assert.throws(()=>normalizeElectronics({receiver:{stages:[[0,2]],calibration:[[100,1,1],[200,1,1]]}}),/sweep or/);
  assert.throws(()=>normalizeElectronics({quality:{ber:[[1,0],[2,.4]]}}),/probability/);
  assert.throws(()=>get({receiver:{adcBits:8,sampleRateMHz:.001}}),/sampling rate/);
  assert.throws(()=>normalizeLink({rfSignalId:''}),/valid shared/);
});
