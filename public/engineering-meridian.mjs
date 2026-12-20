import {meridianFleet} from './pnt-example.mjs';
import {engineeringFixture} from './engineering-mission.mjs';
import {designCases} from './engineering-trades.mjs';

// Civil engineering exercise. Keep the original nominal controller and the
// controlled single-variable studies available separately.
export function meridianStudy(mode='integrated'){
  const p=meridianFleet(),base=engineeringFixture(p),pick=name=>designCases(base).find(d=>d.name===name).config;
  let c=base;
  // The four-hour benchmark includes requirement names in its archived input
  // digest. Keep this historical caption only for that exact demonstration.
  if(mode==='integrated')base.program.requirements.find(r=>r.id==='NAV-01').name='Navigation availability';
  if(mode==='meridian-flight'||mode==='meridian-network'){
    c=pick('Reserved CPU');
    p.name=mode==='meridian-flight'?'Meridian · Integrated flight':'Meridian · Shared stations';
    c.program.requirements.push({...c.program.requirements[0],id:'ATT-01',name:'Wheel reserve',owner:'Attitude',
      metric:'wheelPct',statistic:'max',operator:'atMost',limit:95,units:'%'});
    c.vehicle.patch.enabled=true;
    Object.assign(c.vehicle.dynamics,{threeAxis:true,initialRollDeg:7,initialYawDeg:-12,
      trackerSunKeepoutDeg:25,trackerEarthLimbDeg:12,gyroRangeDegS:10});
    c.vehicle.attitude.initialPitchDeg=6;
    c.vehicle.components.find(x=>x.type==='thruster').zM=-.047;
    c.operations.orbit.propagation='Integrated';
    c.signals.distribution.enabled=true;
    Object.assign(c.signals.integrity,{monitorMode:'Exclude',faultEnabled:true});
    Object.assign(c.signals.response,{responseModel:'Example',delayCorrection:'Table'});
    const baseEdit=(name,path,value)=>({name,path,value:String(value),enabled:true});
    c.study.alternatives=[baseEdit('Single patch','signals.navigation.layout','zenith'),
      baseEdit('Original mount','vehicle.components.'+c.vehicle.components.findIndex(x=>x.type==='thruster')+'.zM',0),
      baseEdit('Monitor only','signals.integrity.monitorMode','Monitor'),
      baseEdit('Uncapped processing','operations.processing.ceilingPct',100),
      baseEdit('Reduced battery','vehicle.battery.capacityWh',64)];
    if(mode==='meridian-network'){
      Object.assign(c.fleet.settings,{enabled:true,coupled:true});
      c.operations.network.downlinkMbps=2;
      c.study.objective='fleetOnTimePct';
      c.study.criteria=[{metric:'fleetOnTimePct',operator:'atLeast',limit:80},{metric:'fleetMinBatteryPct',operator:'atLeast',limit:25}];
      c.study.alternatives=[baseEdit('Two channels','fleet.settings.channels',2),
        baseEdit('Two channels','fleet.settings.groundServers',2),
        baseEdit('More bandwidth','operations.network.downlinkMbps',9)];
    }
  }
  p.workspace.engineering=c;
  return p;
}
