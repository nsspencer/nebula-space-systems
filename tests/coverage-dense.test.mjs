import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import {shellRecords} from '../public/trades.mjs';
import {coverageEstimate,coverageReceiver,computeCoverage,coverageGrid,unionIntervals,summarizeContacts} from '../public/coverage.mjs';
import {streamCoverage,compactCheckpoint,readCheckpoint,packCoverageTile} from '../public/coverage-stream.mjs';
import {evaluateFigures} from '../public/figures.mjs';

const start=Date.UTC(2026,10,1);
const records=shellRecords({planes:2,perPlane:2,inclination:53,phase:15,altitudeKm:600,propagator:'j2'},start,satellite);
const input={records,start,end:start+3600000,stepSeconds:60,mask:10,targets:[],grid:{spacing:2}};

test('estimates use the real grid and time window including the last partial step and resolution tests',()=>{
  const base=coverageEstimate(input);
  assert.equal(base.count,16200);
  assert.equal(base.pairs,64800);
  assert.equal(base.checks,3888000);
  assert.equal(coverageEstimate({...input,end:input.end+1}).frames,61);
  const sensitivity=coverageEstimate({...input,sensitivity:true});
  assert.equal(sensitivity.checks,base.checks+base.pairs*30+4050*4*60);
  const fine=coverageEstimate({...input,grid:{spacing:.25},end:start+86400000});
  assert.equal(fine.count,1036800);
  assert.ok(fine.large&&fine.high>fine.low&&fine.low>base.low);
  const polygon={spacing:.25,mode:'refined',polygon:[[179,20],[-178,20],[-178,24],[179,24]]};
  assert.equal(coverageEstimate({...input,grid:polygon}).checks,coverageGrid(polygon).length*4*360);
});

test('numeric tiles retain scalar metrics, exact passes, handoffs and every contributing history',async()=>{
  const job={...input,requiredCount:2,sensitivity:true};
  const expected=computeCoverage(job,satellite);
  const receiver=coverageReceiver(job);
  const actual=await streamCoverage(job,satellite,{tileSize:127,store:null,onPacket:packet=>{
    const received=structuredClone(packet,{transfer:[packet.data.buffer]});
    receiver.append(received);
  }});
  assert.equal(actual.cells.length,0);
  assert.equal(receiver.cells.length,expected.cells.length);
  actual.cells=receiver.cells;
  assert.deepEqual(actual,expected);
  assert.deepEqual(structuredClone(actual.cells.slice(7400,7412)),expected.cells.slice(7400,7412));
  const figures=[{metric:'passes'},{metric:'longestGapS'},{metric:'coveragePct'}];
  const values=r=>evaluateFigures(r,figures).map(x=>x.value);
  assert.deepEqual(values(actual),values(expected));
});

test('fractional endpoints and a simultaneous handoff survive a packed JSON round trip',()=>{
  const grid={spacing:90},place=coverageGrid(grid)[0];
  const row=(id,seconds)=>{
    const spans=seconds.map(([a,b])=>({start:start+a,end:start+b}));
    return {id,geometric:spans,attitude:spans,daylight:spans,intervals:spans};
  };
  const contacts=[row('a',[[0,4.5],[10,15.25],[21,30]]),row('b',[[4.5,7.25],[12,14]])];
  const cell=summarizeContacts(place,contacts,start,start+100,{requiredCount:1});
  assert.equal(cell.maxSimultaneous,2);
  assert.deepEqual(cell.intervals,unionIntervals(contacts.flatMap(c=>c.intervals)));
  const receiver=coverageReceiver({grid,records:[['a'],['b']],start,end:start+100});
  receiver.append({first:0,count:1,data:packCoverageTile([cell],new Map([['a',0],['b',1]]))});
  assert.deepEqual(JSON.parse(JSON.stringify(receiver.cells[0])),cell);
  assert.deepEqual(receiver.cells[0].revisitsMs,[2.75,5.75]);
  for(const t of [0,4.5,7.25,8,10,15.25,22,30,100]){
    assert.equal(receiver.cells[0].coveredAt(start+t),cell.intervals.some(w=>w.start<=start+t&&start+t<w.end));
  }
  assert.equal(compactCheckpoint(contacts),null);
});

test('browser checkpoint format shares identical stages and declines to quantize partial milliseconds',()=>{
  const spans=[{start,end:start+100},{start:start+200,end:start+29*86400000}];
  const row={id:'42',geometric:spans,attitude:spans,daylight:spans,intervals:spans};
  const value=[null,row,null];
  const packed=compactCheckpoint(value);
  assert.deepEqual(readCheckpoint(packed),value);
  assert.deepEqual(readCheckpoint(compactCheckpoint([null,null])),[null,null]);
  assert.equal(readCheckpoint({...packed,times:packed.times.slice(1)}),null);
  assert.equal(compactCheckpoint([{...row,attitude:[]}]),null);
  spans[0].end+=.25;
  assert.equal(compactCheckpoint(value),null);
});
