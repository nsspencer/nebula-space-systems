// Two synthetic telemetry links from the same spacecraft and a second test carrier.
export const epoch=1797292800000;
export const scenario={name:'Telemetry acceptance',start:epoch,end:epoch+60000,epoch};
const station=(id,label,latitude,longitude)=>({action:'insert',kind:'point',id:'point:'+id,spec:{label,latitude,longitude,heightKm:0}});
const satellite=(key,name,raan)=>({action:'insert',kind:'vehicle',id:'sat:'+key,
  spec:{kind:'ideal',name,epoch,perigeeKm:475,inclination:52,raan}});
const link=(id,name,from,to,frequencyMHz)=>({action:'insert',kind:'rfLink',id,spec:{name,from:'sat:'+from,to:'point:'+to,
  profile:{service:'data',clock:'transmit',frequencyMHz,rxMHz:2200,txPowerW:5}}});
export const setup=[
  station('gs','South',0,-84),station('field','North',1,-85),
  satellite('3000000701','Coast',0),satellite('3000000702','Valley',.5),
  link('downlink','Telemetry','3000000701','gs',2200),link('north','North telemetry','3000000701','field',2200),
  link('source','Test carrier','3000000702','gs',2201)
];
export function settings(paths){
  const [base,other,carrier]=paths;
  return {
    spectrum:{id:base.id,sources:[carrier.id],centerMHz:2200,spanMHz:8,rbwKHz:125,rows:20,seconds:40,filter:'band'},
    study:{id:base.id,step:5,axis:'txPowerW',levels:[1,10],draws:8,seed:441},
    operations:{ids:[base.id,other.id],step:5,legConstraints:true,gate:base.route,requirement:45,
      axis:'lossDb',levels:[33,35],draws:8,seed:514,sampleS:5,commonPct:20,weatherSigma:0}
  };
}
export const mapFor=path=>({id:'accessgrid',path,south:-1,north:1,west:-85,east:-83,spacing:1,stepSeconds:10});
