import test from 'node:test';
import assert from 'node:assert/strict';
import {solveLabTrade,labTradeProject} from '../public/lab-trade.mjs';
import * as lib from 'satellite.js';
import { createScenario,importScenario,exportScenario } from '../public/scenarios.mjs';
import { createVehicle } from '../public/vehicles.mjs';
import { buildGraph, newEngine } from '../public/lab-engine.mjs';
import { defineChain } from '../public/studio-chains.mjs';
import { routeId } from '../public/chain-model.mjs';
import {downlinkReader,inspectPass,linkSegments} from '../public/studio-link-pass.mjs';
import {normalizeLink,linkCalculator,patternReader,rainCoefficients} from '../public/studio-link-budget.mjs';
import {createEvaluator} from '../public/components.mjs';
const start=Date.UTC(2026,2,20,12),end=start+1200000,mid=start+600000;
const earth=6378.137,altitude=600,r=earth+altitude,deg=Math.PI/180;
const w=Math.sqrt(398600.4418/r**3),spin=7.2921158553e-5;
const ra=(lib.gstime(mid/86400000+2440587.5)-w*600)/deg;
const station={id:'site',label:'Equator',latitude:0,longitude:0},sat='sat:3000000001';
const record=createVehicle({id:sat.slice(4),name:'Survey',kind:'ideal',epoch:start,perigeeKm:altitude,inclination:0,raan:(ra+360)%360},lib);
const context={start,end,record,station,lib};
const p=createScenario({start,end,targets:[station],records:[record]});
const profile=normalizeLink({clock:'simultaneous',frequencyMHz:12000,minElevation:5,txPowerW:5,zenithDb:0});
const result=inspectPass(profile,context);
const chain=defineChain(p,{name:'Adaptive downlink',mode:'adaptive',paths:[{nodes:[sat,'point:site'],legs:[{profile}]}]});
p.lab=chain.lab;
const path=routeId(chain.id,0),channel=path+'-hop1-rate';
const close=(a,b,tol)=>assert.ok(Math.abs(a-b)<tol,a+' differs from '+b);
const open=p=>importScenario(exportScenario(p,{includePrivate:true}));

test('closed form equatorial pass independently verifies Friis, threshold crossing times and integrated throughput',()=>{
  // Direct linear-power calculation independent of the production signal,
  // access, integration and Earth-fixed routines. For a circular equatorial
  // orbit the geocentric separation advances at w minus Earth spin.
  const mask=5*deg;
  const horizon=Math.sqrt(r*r-(earth*Math.cos(mask))**2)-earth*Math.sin(mask);
  const wavelength=299792458/(12e9),thermal=1.380649e-23*290,rs=1e7;
  const gain=10**(12/10)*10**(35/10)/10**(.1);
  const power=5*gain*(wavelength/(4*Math.PI*600000))**2;
  const center=downlinkReader(profile,context)(mid);
  close(10**(center.powerDbw/10)/power,1,1e-11);
  close(center.cn0,10*Math.log10(power/thermal),1e-9);
  const duration=range=>2*Math.acos(Math.min(1,(r*r+earth*earth-range*range)/(2*r*earth)))/(w-spin);
  const maxRange=wavelength/(4*Math.PI)*Math.sqrt(5*gain/(10**.1*thermal*rs))/1000;
  let previous=0,expected=0;
  for(const [efficiency,threshold] of [[.490243,-2.35],[.988858,1],[1.487473,4.03],[1.779991,5.5],[2.228124,7.91],[2.478562,9.35]]){
    const seconds=duration(Math.min(horizon,maxRange/Math.sqrt(10**(threshold/10))));
    expected+=(efficiency-previous)*rs*seconds/8e6;
    previous=efficiency;
  }
  close(result.volumeMB,expected,.005);
  close(result.usableS,duration(horizon),.002);
  assert.equal(new Set(result.rows.filter(r=>r.mode).map(r=>r.mode)).size,4);
  const windows=linkSegments(profile,{...context,...result.access[0]});
  close(windows.reduce((n,r)=>n+r.rateMbps*(r.end-r.start)/8000,0),expected,.005);
  const service=newEngine(lib).run(open(p),{id:chain.id,mode:'routes',stepSeconds:2});
  assert.equal(service.yes.length,1);
  close(service.yes[0].start,windows[0].start,2);
  close(service.yes[0].end,windows.at(-1).end,2);
});

test('published P.838-3 coefficients and cyclic azimuth cuts drive rain and gain',()=>{
  rainCoefficients(20).forEach((x,i)=>close(x,[.09164,.09611,1.0568,.9847][i],.00005));
  rainCoefficients(12).forEach((x,i)=>close(x,[.02386,.02455,1.1825,1.1216][i],.00005));
  const txPattern=[[0,0,0],[0,90,-10],[0,180,-50],[180,0,0],[180,90,-30],[180,180,-50]];
  const gain=patternReader(normalizeLink({txPattern}).txPattern);
  assert.equal(gain(-90,45),-10);
  assert.equal(gain(270,90),-20);
  assert.equal(gain(360,90),-10);
  assert.throws(()=>normalizeLink({txPattern:txPattern.slice(0,-1)}),/azimuth/);
  const weather=downlinkReader({...profile,rainRate:40,rainHeightKm:4},context)(mid);
  const k=(.02386+.02455)/2,alpha=(.02386*1.1825+.02455*1.1216)/(2*k);
  close(weather.rainDb,4*k*40**alpha,.003);
  const profileWithCuts={...profile,txPattern,txLaw:'nadir'};
  const read=downlinkReader(profileWithCuts,context);
  assert.ok(read(mid).txGainDbi>read(mid+300000).txGainDbi);
});

test('time tags, short interference, orthogonal polarization and mistuning explain failed service',()=>{
  const read=raw=>downlinkReader({...profile,...raw},context)(mid);
  assert.equal(read({txPol:'rhcp',rxPol:'lhcp'}).reason,'Orthogonal polarization');
  close(read({txPol:'rhcp'}).polarizationDb,3.0102999566,1e-8);
  assert.equal(read({rxMHz:12100}).reason,'Outside receiver band');
  assert.equal(read({start:mid+1}).reason,'Outside profile window');
  assert.equal(read({interferenceDbw:-65}).reason,'Interference');
  assert.equal(read({rainRate:150}).reason,'Rain attenuation');
  const scenario={...profile,environment:[[mid,0,0,-60],[mid+80,0,0,-300]]};
  const windows=linkSegments(scenario,{...context,start:mid-1000,end:mid+1000});
  assert.deepEqual(windows.map(r=>[r.start,r.end]),[[mid-1000,mid],[mid+80,mid+1000]]);
  assert.throws(()=>normalizeLink({environment:[...scenario.environment].reverse()}),/increasing/);
  const tx=read({clock:'transmit'}),rx=downlinkReader({...profile,clock:'receive'},context)(tx.receiveTime);
  close(tx.delayS,600/299792.458,1e-9);
  close(rx.transmitTime,mid,.001);
  close(tx.rangeKm,rx.rangeKm,1e-6);
  assert.equal(read({clock:'simultaneous'}).delayS,0);
  const route={...station,geometry:{kind:'route',vertices:[[0,0,0,mid],[1,0,0,mid+60000]]}};
  const mobile=downlinkReader(profile,{...context,station:route});
  assert.equal(mobile(mid-1),null);
  assert.ok(Math.abs(mobile(mid+30000).dopplerHz-downlinkReader(profile,context)(mid+30000).dopplerHz)>10);
});

test('adaptive rate, noise, losses and margin are composable fields and respond to promoted trials',()=>{
  const q=open(p),g=buildGraph(q),e=createEvaluator({project:q,library:lib,objects:g.objects});
  const read=downlinkReader(profile,context);
  for(const t of [mid,mid+120000,mid-200000]){
    const b=read(t);
    assert.equal(e.at(channel,t),b.rateMbps);
    close(e.at(path+'-margin',t),b.marginDb,1e-8);
    close(e.at(path+'-hop1-esNo',t),b.esNo,1e-8);
  }
  assert.equal(g.unit(path+'-hop1-powerDbw'),'dBW');
  assert.equal(g.unit(channel),'Mbit/s');
  const recipe={dimensions:[{node:channel,key:'interferenceDbw',values:[-300,-70]}],
    metrics:[{node:channel,stat:'max',direction:'max'},{node:chain.id,stat:'duration'}]};
  const trade=solveLabTrade(p,recipe,lib);
  assert.ok(trade.rows[0].m0>0&&trade.rows[0].m1>0);
  assert.equal(trade.rows[1].m0,0);
  assert.equal(trade.rows[1].m1,0);
  const promoted=open(labTradeProject(p,recipe,1,lib));
  assert.equal(newEngine(lib).run(promoted,{id:channel,mode:'at',time:mid}).value,0);
});
