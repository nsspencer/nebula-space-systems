import {createVehicle} from './vehicles.mjs';
import {createScenario} from './scenarios.mjs';
import {clockLibrary,newStudy} from './pnt-settings.mjs';
import {presetLayout} from './pnt-mount-ui.mjs';

// Both the browser and the independent verification fixtures use this exact pair.
export function meridianFleet(){
  const p=pntExample(true);
  p.name='Meridian · Integrated mission';
  p.records.push(createVehicle({kind:'ideal',epoch:p.start,id:'3000000222',name:'Meridian 02',perigeeKm:550,
    inclination:52,raan:79,anomaly:348.45,model:'cubesat-6u-wings',attitude:'lvlh',color:'#efb971'}));
  return p;
}

// A repeatable civil timing exercise, independent of catalog and observer.
export function pntExample(antennaStudy=false){
  const start=Date.UTC(2026,11,15),id='3000000221';
  const record=createVehicle({kind:'ideal',epoch:start,id,name:'Meridian 01',perigeeKm:550,
    inclination:52,raan:79,anomaly:348,model:'cubesat-6u-wings',attitude:'lvlh',color:'#7be6da'});
  const p=createScenario({name:'Meridian · Navigation and timing',start,end:start+4*3600000,
    records:[record],selectedId:id,targets:[{id:'station',label:'Atlantic buoy',latitude:0,longitude:-6,heightKm:.004}]});
  const buoy=newStudy(p,'point:station','buoy'),craft=newStudy(p,'sat:'+id,'space');
  Object.assign(buoy,{name:'Buoy · GNSS interruption',outageStartS:3600,outageDurationS:1800,guide:'sat:'+id});
  Object.assign(buoy.link,{outageStartS:3600,outageDurationS:1800});
  Object.assign(craft,{name:'Orbiter · station transfer',peer:'point:station',guide:'point:station',timing:'transfer',stepS:10});
  craft.link.intervalS=20;
  presetLayout('zenith',craft.hardware);
  p.workspace={...p.workspace,pnt:{version:1,active:buoy.id,clocks:clockLibrary(),studies:[buoy,craft]}};
  if(antennaStudy){
    p.name='Meridian · GNSS antenna trade';
    const bank=p.workspace.pnt;
    bank.active='zenith';bank.studies=[];
    for(const [key,name,layout,mode] of [
      ['zenith','Zenith · spacecraft','zenith','studio'],
      ['side','Side +X · spacecraft','side','studio'],
      ['nadir','Nadir · spacecraft','nadir','studio'],
      ['solar','Zenith · Sun pointing','zenith','solar'],
      ['inertial','Zenith · inertial','zenith','inertial'],
      ['tumble','Zenith · tumbling','zenith','tumble'],
      ['dual','Dual ±Z · Sun pointing','dual','solar'],
      ['six','Six faces · tumbling','diversity','tumble'],
      ['obstructed','Zenith · panel in view','zenith','studio'],
      ['relocated','Zenith · mount shifted','zenith','studio'],
      ['control','Geometry only','zenith','studio']
    ]){
      const study=structuredClone(craft);
      Object.assign(study,{id:key,name,timing:'gnss'});
      const h=presetLayout(layout,study.hardware);
      h.enabled=key!=='control';
      // Illustrative bus, declared in PNT body coordinates, metres.
      h.boxes=[[-.1,-.05,-.15,.1,.05,.15]];
      if(key==='obstructed'||key==='relocated')h.boxes.push([.01,-.12,.22,.28,.12,.23]);
      if(key==='relocated')h.antennas[0].mountM=[-.095,0,.16];
      study.pose.mode=mode;
      if(mode==='tumble')Object.assign(study.pose,{rateXDegS:.6,rateYDegS:.3,rateZDegS:.1});
      bank.studies.push(study);
    }
  }
  return p;
}
