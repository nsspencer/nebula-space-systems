import test from 'node:test';
import assert from 'node:assert/strict';
import * as satellite from 'satellite.js';
import * as wasm from 'satellite-bulk';
import {createVehicle} from '../public/vehicles.mjs';
import {ireneEphemeris,ireneInput} from '../public/radiation-ephemeris.mjs';
import {readIreneFile} from '../public/radiation-irene.mjs';
import {radiationExample} from '../examples/radiation-trades.mjs';

const p=radiationExample(),start=p.start;
async function vertices(file){
  const text=await file.blob.text();
  assert.match(text,/^# UTC MJD, GEO X\(km\), GEO Y\(km\), GEO Z\(km\)\r\n/);
  assert.doesNotMatch(text,/[^\x20-\x7e\r\n]/);
  const data=text.trimEnd().split('\r\n').slice(1).map(row=>row.split(',').map(Number));
  assert.equal(data.length,file.count);
  for(const row of data)assert.ok(row.length===4&&row.every(Number.isFinite));
  return data;
}
const millis=row=>Math.round((row[0]-40587)*86400000);

test('IRENE exports exact ephemeris endpoints, a partial step and true Earth-fixed XYZ in km',async()=>{
  const samples=[[start,7000,0,0,0,7,0],[start+1000,7000,7,0,0,7,0]];
  const arc=createVehicle({name:'TEME samples',kind:'ephemeris',epoch:start,
    source:JSON.stringify({frame:'TEME',timeScale:'UTC',samples})},satellite);
  const settings={offset:.123,duration:.877,step:.4,life:8};
  const result=await ireneEphemeris(p,arc,settings,satellite);
  const data=await vertices(result);
  assert.deepEqual(data.map(millis),[start+123,start+523,start+923,start+1000]);
  for(const row of data){
    const t=millis(row);
    const xyz=satellite.eciToEcf({x:7000,y:7*(t-start)/1000,z:0},satellite.gstime(t/86400000+2440587.5));
    assert.ok(Math.hypot(row[1]-xyz.x,row[2]-xyz.y,row[3]-xyz.z)<1e-7);
  }
  await assert.rejects(ireneEphemeris(p,arc,{...settings,duration:.878},satellite),/does not cover/);
});

test('WASM SGP4 exports the same GEO vertices across chunk boundaries and a shorter final step',async()=>{
  const gp=['100','GP',start,15.6,.001,51.6,30,10,155,0,0,0];
  const settings={step:12,duration:24597.89,engine:'wasm'},progress=[];
  const runtime=async()=>({...wasm,runtime:await wasm.createSingleThreadRuntime()});
  const bulk=await vertices(await ireneEphemeris(p,gp,settings,satellite,(fraction,label)=>progress.push({fraction,label}),runtime));
  const direct=await vertices(await ireneEphemeris(p,gp,{...settings,engine:'js'},satellite));
  assert.equal(bulk.length,2051);
  assert.equal(millis(bulk.at(-1)),start+24597890);
  assert.equal(progress.length,2);
  assert.match(progress[0].label,/WASM SGP4/);
  assert.equal(progress.at(-1).fraction,1);
  for(const [i,row] of bulk.entries()){
    assert.equal(row[0],direct[i][0]);
    for(const j of [1,2,3])assert.ok(Math.abs(row[j]-direct[i][j])<1e-7);
  }
});

test('Matched AE9 and AP9 commands request full mean fluence using a common 24 h ephemeris',async()=>{
  const file=await ireneEphemeris(p,p.records[1],{step:60,life:3},satellite);
  const rows=await vertices(file);
  assert.equal(rows.length,1441);
  assert.equal(rows[0][0],61390);
  assert.equal(rows.at(-1)[0],61391);
  for(const [species,model,lo,hi] of [['electron','AE9',.04,10],['proton','AP9',.1,1000]]){
    const {blob,filename,command,output}=ireneInput(file.filename,species);
    const args=Object.fromEntries((await blob.text()).trim().split('\r\n').filter(l=>!l.startsWith('#')).map(l=>l.split(': ')));
    assert.equal(command,'CmdLineIrene -i '+filename);
    assert.equal(args.OrbitFile,file.filename);
    assert.equal(args.ModelType,model);
    assert.equal(args.ModelDBDir,'$IRENE_DB');
    assert.equal(args.FluxType,'1PtDiff');
    assert.equal(args.FluxOut,'Mean');
    assert.equal(args.FluenceOut,'True');
    assert.equal(args.AccumMode,'Full');
    assert.equal(args.AsciiOutput,'Fluence');
    assert.equal(output,args.OutFile.replace(/\.txt$/,'_mean_fluenceFull.txt'));
    for(const [k,v] of Object.entries({TimeSpec:'MJD',CoordSys:'GEO',CoordUnits:'km',DataDelim:'Comma'})){
      assert.equal(args[k],v);assert.equal(args['In'+k],v);
    }
    const energy=args.Energies.split(',').map(Number);
    assert.equal(energy[0],lo);assert.equal(energy.at(-1),hi);
    assert.ok(energy.every((e,i)=>!i||e>energy[i-1]));
    // Fabricate a documented single-row Full result to verify compatibility
    // with the reader, without claiming that we executed the AFRL binary.
    const mock=['# Irene Model output file: '+output,'# Irene Software Version: 1.58.001',
      '# Model type: '+model,'# Flux type: 1PtDiff','# Flux direction: Omnidirectional',
      '# Energy levels (MeV): '+energy.join(' '),'# Time format: Modified Julian Date',
      '# Coordinate system: GEO Cartesian in km','# Data Delimiter: comma',
      '# datetime(MJD),posx(km),posy(km),posz(km),'+energy.map(()=>'fluence').join(',')+'(#/cm^2/MeV)',
      rows.at(-1).concat(energy.map((v,i)=>100+i)).join(',')].join('\r\n');
    const imported=await readIreneFile(new Blob([mock]),species);
    assert.equal(imported.csv,energy.map((v,i)=>v+','+(100+i)).join('\n'));
  }
});

test('IRENE rejects invalid windows, unsupported model dates and malformed filenames',async()=>{
  const spacecraft=p.records[0];
  await assert.rejects(ireneEphemeris(p,spacecraft,{offset:86400},satellite),/inside the scenario/);
  for(const year of [1949,2050]){
    const start=Date.UTC(year,0,1);
    await assert.rejects(ireneEphemeris({start,end:start+1000},spacecraft,{},satellite),/1950 through 2049/);
  }
  for(const filename of ['../test.txt','with spaces.txt','data\nOutFile:x.txt','$PATH.txt']){
    assert.throws(()=>ireneInput(filename,'proton'),/filename/);
  }
  assert.throws(()=>ireneInput('orbit.txt','ion'),/electron or proton/);
});
