// Shared provider columns for the study windows and the automation dispatcher.
import {systemsOutputs} from './systems-schema.mjs';

export const pntLabels={
  installedDelayNs:'Instrument delay|ns',delayResidualNs:'Delay residual|ns',timingCalibrated:'Valid timing calibration',calibrationStatus:'Calibration status',
  positionM:'3D error|m',velocityMps:'Speed vector error|m/s',timingNs:'Time error|ns',timingPpb:'Frequency error|ppb',
  phaseNs:'Free time|ns',frequencyPpb:'Free frequency|ppb',phaseSigmaNs:'Free time σ|ns',frequencySigmaPpb:'Free frequency σ|ppb',coastRatePpb:'Coast rate|ppb',
  phaseMeanNs:'Mean time|ns',referenceNs:'Reference time|ns',pdop:'PDOP',gdop:'GDOP',hdop:'HDOP',vdop:'VDOP',tdop:'TDOP',
  visible:'Tracked',geometric:'Above mask',blocked:'Blocked or masked',weak:'Below threshold',acquiring:'Acquiring',other:'Other losses',switches:'Antenna switches',
  minCn0:'Lowest tracked C/N₀|dB-Hz',meanCn0:'Mean tracked C/N₀|dB-Hz',
  used:'Used',valid:'PVT valid',reason:'Solution',clockEstimateNs:'Estimated time|ns',frequencyEstimatePpb:'Estimated rate|ppb',
  positionSigmaM:'Position formal RMS|m',velocitySigmaMps:'Velocity formal RMS|m/s',clockSigmaNs:'Time σ|ns',driftSigmaPpb:'Rate σ|ppb',
  codeRmsM:'Code residual RMS|m',rateRmsMps:'Rate residual RMS|m/s',x:'ECEF X|m',y:'ECEF Y|m',z:'ECEF Z|m',
  vx:'ECEF Vx|m/s',vy:'ECEF Vy|m/s',vz:'ECEF Vz|m/s',eastM:'East|m',northM:'North|m',upM:'Up|m',horizontalM:'Horizontal|m',
  relativeNs:'Local − reference|ns',relativePpb:'Relative rate|ppb',transferNs:'Transfer residual|ns',transferPpb:'Transfer rate residual|ppb',
  gnssNs:'GNSS residual|ns',gnssPpb:'GNSS rate residual|ppb',gnssAgeS:'Last fix age|s',ageS:'Sync age|s',status:'Link',
  transferSigmaNs:'Transfer σ|ns',transferSigmaPpb:'Transfer rate σ|ppb',forwardS:'Forward|s',reverseS:'Reverse|s',
  rangeM:'Link distance|m',measuredNs:'Clock reading|ns',estimateNs:'Offset estimate|ns',estimatePpb:'Rate estimate|ppb',
  innovationNs:'Innovation|ns',carrierHz:'Carrier error|Hz',equivalentM:'Light distance error|m',
  t1S:'t₁|s',t2S:'t₂|s',t3S:'t₃|s',t4S:'t₄|s',pointingArcsec:'Pointing error|arcsec',trackArcsec:'Track error|arcsec',
  alongM:'Along path|m',crossM:'Normal to path|m',distanceM:'Reference distance|m',rangeErrorM:'Range error|m',
  azDeg:'Command azimuth|°',elDeg:'Command elevation|°',closingMps:'Closing speed|m/s',slewErrorArcsecS:'Slew error|arcsec/s',
  ux:'Direction X',uy:'Direction Y',uz:'Direction Z',dux:'Direction rate X|1/s',duy:'Direction rate Y|1/s',duz:'Direction rate Z|1/s'
};

export const headline={minCharge:['Minimum charge','%'],generatedWh:['Solar available','Wh'],demandWh:['Requested','Wh'],
  unservedWh:['Unserved','Wh'],curtailedWh:['Curtailed','Wh'],finalWh:['Final stored','Wh'],minBatteryK:['Coldest battery','K'],maxBatteryK:['Hottest battery','K'],
  maxPointing:['Peak pointing error','°'],maxMomentum:['Peak wheel use','%'],wheelLimitedS:['Wheel limits','s'],underReserveS:['Below reserve','s'],
  outsideTempS:['Outside battery limits','s'],unservedS:['Power shortfall','s'],eclipseS:['Umbra','s'],penumbraS:['Penumbra','s'],
  finiteBurnS:['Finite thrust on','s'],fuelUsed:['Fuel consumed','kg'],finalMass:['Final mass','kg'],deltaV:['Added Δv','m/s'],
  maxBalanceW:['Peak energy residual','W'],steps:['Integration steps','1']};

export function pntBatches(result,study){
  const columns={};
  for(const [k,title] of Object.entries(pntLabels)){
    if(!result.rows.some(r=>Number.isFinite(r[k])||typeof r[k]==='boolean'))continue;
    const [label,unit]=title.split('|');
    const hold=['valid','timingCalibrated','visible','geometric','blocked','weak','acquiring','other','switches','used'].includes(k);
    columns[k]=[label,unit,hold?'hold':'linear'];
  }
  return [{id:'history',title:study.name,frame:'PNT · ECEF position and velocity · '+study.source,
    gapSeconds:result.period.step/1000,rows:result.rows,columns}];
}
export function systemsBatches(result,title){
  return [
    {id:'state',title,rows:result.rows,columns:systemsOutputs,gapSeconds:result.settings.sampleS},
    {id:'summary',title:title+' · Summary',summary:result.summary,columns:headline}
  ];
}
