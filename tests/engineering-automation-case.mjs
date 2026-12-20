export function setupCampaign(catalog,draws=9){
  const {setup,scenario,example}=catalog.find(d=>d.domain==='engineering');
  const alternative=(path,value)=>({enabled:true,name:'Reinforced',path,value:String(value)});
  const study={draws,sampler:'SHA-256',seed:713,parallelism:1,requireCompliance:true,
    criteria:[{metric:'minBatteryPct',operator:'atLeast',limit:65}],
    alternatives:[alternative('vehicle.battery.capacityWh',240),alternative('qualification.mechanics.fasteners',12),
      alternative('qualification.mechanics.sectionPerFastenerMm3',180)],
    uncertainties:[{enabled:true,path:'vehicle.battery.initialPct',distribution:'uniform',low:70,high:85,group:'',rho:0}]};
  const command={...example,spec:{...example.spec,study}};
  return {commands:[...setup,command],study,scenario:{...scenario,name:'Mount qualification',end:scenario.start+600000}};
}
