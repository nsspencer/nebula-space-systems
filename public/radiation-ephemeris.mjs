// CmdLineIrene 1.58.001, User's Guide pp. 12–24, 26, 39, 44, 77 and 81.
// All three files are local ASCII text, without executable content.
import {radiationTrack} from './radiation-orbit.mjs';
import {radiationTrajectoryId} from './radiation-pedigree.mjs';
import {check,normalizeRadiation,radiationInterval} from './radiation-settings.mjs';

const plain={type:'text/plain;charset=us-ascii'};
const format='MJD · GEO XYZ · km · comma';
const stamp=t=>new Date(t).toISOString().replace(/[-:.]/g,'');
const crlf='\r\n';

export async function ireneEphemeris(project,record,settings,library,progress=()=>{},runtimeFactory){
  const c=normalizeRadiation(settings);
  const {start,end}=radiationInterval(project,c);
  check(start>=Date.UTC(1950,0,1)&&end<Date.UTC(2050,0,1),
    'CmdLineIrene 1.58 supports ephemeris dates from 1950 through 2049 UTC.');
  check(/^\d{1,10}$/.test(record[0]),'Expected a numeric spacecraft ID.');
  const filename='OF_'+record[0]+'_'+stamp(start)+'_'+stamp(end)+'_'+Math.round(c.step*1000)+'ms_'+radiationTrajectoryId(record).slice(0,20)+'.orbit.txt';
  const chunks=['# UTC MJD, GEO X(km), GEO Y(km), GEO Z(km)'+crlf],rows=[],status={};
  let count=0;
  const track=radiationTrack(record,start,end,c.step,library,c.engine,status,runtimeFactory,{endpoints:true});
  for await(const {time,fixed} of track){
    const mjd=40587+time/86400000;
    rows.push([mjd.toFixed(12),fixed.x.toFixed(9),fixed.y.toFixed(9),fixed.z.toFixed(9)].join(',')+crlf);
    ++count;
    // Keep large ephemerides segmented. Avoid a single multi-year JS string.
    if(rows.length===2048||count===status.count){
      chunks.push(new Blob([rows.join('')],plain));
      rows.length=0;
      await progress(count/status.count,'Orbit file · '+status.engine);
    }
  }
  return {blob:new Blob(chunks,plain),filename,count,format};
}

// The AE9 native energy grid and the AP9 native nodes through 700 MeV,
// followed by a 1 GeV endpoint at the upper limit of Studio's transport.
// The 1.2 and 2 GeV AP9 nodes exceed that transport range.
const energies={
  electron:[.04,.07,.1,.25,.5,.75,1,1.5,2,2.5,3,3.5,4,4.5,5,5.5,6,6.5,7,8.5,10],
  proton:[.1,.2,.4,.6,.8,1,2,4,6,8,10,15,20,30,50,60,80,100,150,200,300,400,700,1000]
};

export function ireneInput(orbitFile,species){
  check(typeof orbitFile==='string'&&/^[a-z0-9][a-z0-9_.-]{0,120}\.txt$/i.test(orbitFile),
    'Use the original ephemeris filename without a directory or spaces.');
  check(species==='electron'||species==='proton','Choose electron or proton for the IRENE input.');
  const model=species==='electron'?'AE9':'AP9';
  const prefix=orbitFile.replace(/(?:\.orbit)?\.txt$/i,'')+'.'+model;
  const filename=prefix+'.input.txt';
  const body=[
    '# CmdLineIrene 1.58.001. Set IRENE_DB to your installation modelData folder.',
    '# Run from a fresh directory containing this input and its matching OrbitFile.',
    'ModelType: '+model,
    'ModelDBDir: $IRENE_DB',
    'OrbitFile: '+orbitFile,
    'InTimeSpec: MJD','InCoordSys: GEO','InCoordUnits: km','InDataDelim: Comma',
    'OutFile: '+prefix+'.output.txt',
    'TimeSpec: MJD','CoordSys: GEO','CoordUnits: km','DataDelim: Comma',
    'FluxType: 1PtDiff','Energies: '+energies[species].join(','),
    'FluxOut: Mean','FluenceOut: True','AccumMode: Full','AsciiOutput: Fluence',''
  ].join(crlf);
  return {blob:new Blob([body],plain),filename,command:'CmdLineIrene -i '+filename,
    output:prefix+'.output_mean_fluenceFull.txt'};
}
