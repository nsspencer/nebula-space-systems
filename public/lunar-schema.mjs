// The wizard, parameter editor, report browser and exports use one schema.
export const lunarOrbitFields=[
  ['axisKm','Semimajor axis · km',1837.4,1737.4],
  ['eccentricity','Eccentricity',0,0,1],
  ['inclinationDeg','Inclination · °',90,0,180],
  ['nodeDeg','Ascending node · °',0],
  ['periDeg','Argument of periapsis · °',0],
  ['meanDeg','Mean anomaly at epoch · °',0],
  ['epochOffsetS','Offset from scenario epoch · TT s',0]
];
export const lunarStationFields=[
  ['latitudeDeg','Latitude · ° N',0,-90,90],
  ['longitudeDeg','Longitude · ° E',0,-180,180],
  ['heightKm','Height above sphere · km',0,0]
];
export const lunarFields={
  altitudeKm:['Height above Moon','km'],
  latitudeDeg:['Subsatellite latitude','°'],
  longitudeDeg:['Subsatellite longitude','°'],
  stationElevationDeg:['Station elevation','°'],
  stationRangeKm:['Station range','km'],
  relayRangeKm:['Relay range','km'],
  delayMs:['Relay vacuum delay','ms'],
  clearanceKm:['Relay limb clearance','km'],
  sunlight:['Visible solar fraction','1'],
  sunMarginDeg:['Moon outer shadow margin','°'],
  umbraMarginDeg:['Moon umbra margin','°'],
  earthShadowDeg:['Earth outer shadow margin','°'],
  earthUmbraDeg:['Earth umbra margin','°']
};
export const lunarEvents={
  station:['Station access','stationElevationDeg','gte'],
  relay:['Relay visible','clearanceKm','gte'],
  shadow:['Moon shadow','sunMarginDeg','lte'],
  umbra:['Moon umbra','umbraMarginDeg','lte'],
  earthShadow:['Earth shadow','earthShadowDeg','lte'],
  earthUmbra:['Earth umbra','earthUmbraDeg','lte']
};
export function lunarSource(k){
  if(['stationElevationDeg','stationRangeKm'].includes(k))return 'lunarStationValue';
  if(['clearanceKm','relayRangeKm','delayMs'].includes(k))return 'lunarRelayValue';
  return 'lunarValue';
}
export function lunarRecipe({id='moon',name='Moon',orbit,station,relayCommand,relayId=relayCommand?.id,mask=0,stepSeconds=30,searchSeconds=15,action='insert'}){
  if(!relayId||!name?.trim()||!orbit||!station)throw Error('Supply a name, Moon orbit, station and Earth relay.');
  const commands=[],channels=[],key=k=>id+'-'+k;
  if(relayCommand)commands.push(relayCommand);
  function field(k,label,op,params,refs={}){
    commands.push({action,id:key(k),kind:'component',spec:{name:name+' · '+label,op,params,refs}});
    if(op!=='lunarOrbit'&&op!=='lunarStation')channels.push(key(k));
    return key(k);
  }
  const orbiter=field('orbiter','Orbiter','lunarOrbit',orbit);
  const surface=field('surface','Station','lunarStation',station);
  for(const [quantity,[label]] of Object.entries(lunarFields)){
    const op=lunarSource(quantity);
    field(quantity,label,op,{quantity},op==='lunarValue'?{orbiter}:op==='lunarStationValue'?{orbiter,station:surface}:{orbiter,relay:relayId});
  }
  for(const [k,[label,quantity,relation]] of Object.entries(lunarEvents))
    field(k,label,'threshold',{relation,threshold:k==='station'?mask:0},{value:key(quantity)});
  field('chain','Station and relay','and',{},{a:key('station'),b:key('relay')});
  commands.push({action,id:key('report'),kind:'report',spec:{name:name+' · Mission timeline',channels,stepSeconds,
    selection:{eventStep:searchSeconds}}});
  return {version:1,commands};
}
