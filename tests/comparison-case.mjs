// Constructed output format for parsing, trajectory, fluence and dose tests.
// Values are synthetic fixtures. They are not radiation predictions.
export const energies=[.1,1,2];
export const levels=[200000000,100000000,50000000];
export const referenceCsv=energies.map((x,i)=>x+','+levels[i]).join('\n');
export function products(name,coordinates,dx=0){
  const positions=coordinates.trim().split(/\r?\n/).slice(1);
  return ['AE9','AP9'].map(model=>{
    const file=name.replace('.orbit.txt','.'+model+'.output_mean_fluenceFull.txt');
    const headers=['# Irene Model output file: '+file,'# Irene Software Version: 1.58.001',
      '# Model type: '+model,'# Flux type: 1PtDiff','# Flux direction: Omnidirectional',
      '# Energy levels (MeV): '+energies.join(' '),'# Time format: Modified Julian Date',
      '# Coordinate system: GEO Cartesian in km','# Data Delimiter: comma',
      '# datetime(MJD),posx(km),posy(km),posz(km),fluence,fluence,fluence(#/cm^2/MeV)'];
    for(const [i,line] of positions.entries()){
      const coords=line.split(',');
      if(i===4)coords[1]=String(Number(coords[1])+dx);
      headers.push([...coords,...levels.map(x=>x*i/(positions.length-1))].join(','));
    }
    return {name:file,text:headers.join('\r\n')};
  });
}
export function settings(catalog){
  const bus=catalog.find(c=>c.domain==='spacecraft-systems').example;
  const nav=catalog.find(c=>c.domain==='pnt').example;
  const dose=catalog.find(c=>c.domain==='radiation').example;
  const source=dose.source;
  return {source,commands:[...catalog[0].setup,bus,
    {...bus,source:'economy',spec:{...bus.spec,name:'Low load',params:{...bus.spec.params,baseW:20}}},
    {...nav,spec:{...nav.spec,trials:3}},
    {...nav,source:'@pnt:highMask',spec:{...nav.spec,name:'High mask',gnss:{maskDeg:30}}},
    {...dose,spec:{...dose.spec,step:60,duration:600,depths:'1, 2.54, 5',
      protonReference:referenceCsv,electronReference:referenceCsv,spectrumReferenceSource:'Constructed test values'}}]};
}
