export const epoch=Date.UTC(2026,11,15),day=86400000;
const insertion=(id,spec)=>({action:'insert',kind:'vehicle',id:'sat:'+id,
  spec:{kind:'ideal',epoch,propagator:'two-body',...spec}});
const common={inclination:51.6,raan:100};
export const chaser=insertion('3000000401',{...common,name:'Inspector',perigeeKm:540,anomaly:0,
  sequence:{massKg:100,propellantKg:20,ispSeconds:310,segments:[
    {type:'impulse',ricMps:[-25,10,10]},{type:'coast',seconds:900},
    {type:'coast',seconds:900},{type:'impulse',ricMps:[0,-10,-5]}
  ]}});
export const reference=insertion('3000000402',{...common,name:'Research lab',perigeeKm:550,anomaly:.1});
export const circle=insertion('3000000403',{name:'Arc',perigeeKm:550,inclination:30,raan:0,anomaly:0});
export const expectedMetres=[0,125,500];

// Closed-form circular Kepler orbit, independent of the program's propagator.
// Apply deliberate Cartesian offsets to test scoring units and exact horizons.
export function circularReference(name='Truth'){
  const r=6378.137+550,n=Math.sqrt(398600.4418/r**3),inc=Math.PI/6;
  const lines=['CCSDS_OEM_VERS = 2.0','META_START','OBJECT_NAME = '+name,'OBJECT_ID = 2026-001A',
    'CENTER_NAME = EARTH','REF_FRAME = TEME','TIME_SYSTEM = UTC','START_TIME = '+new Date(epoch).toISOString(),
    'STOP_TIME = '+new Date(epoch+day*7).toISOString(),'META_STOP'];
  for(let i=0;i<=168;i++){
    const theta=i*3600*n,s=Math.sin(theta),c=Math.cos(theta);
    const dx=i===72?.125:i===168?-.5:0;
    lines.push([new Date(epoch+i*3600000).toISOString(),r*c+dx,r*s*Math.cos(inc),r*s*Math.sin(inc),
      -n*r*s,n*r*c*Math.cos(inc),n*r*c*Math.sin(inc)].join(' '));
  }
  return lines.join('\n');
}
