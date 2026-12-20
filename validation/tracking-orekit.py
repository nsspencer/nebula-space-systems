"""Independent synthetic civil station observations. Uses only Orekit inputs."""
import json, os, platform, random, sys
from pathlib import Path
from math import radians, degrees
from hashlib import sha256
from datetime import datetime, timedelta, timezone
from importlib.util import spec_from_file_location, module_from_spec

here=Path(__file__).resolve().parent
if sys.platform=="win32" and not os.getenv("JAVA_HOME"):
    vm=next(Path(os.getenv("ProgramFiles")).glob("Java/jdk-*/bin/server/jvm.dll"),None)
    if vm:
        os.environ["JAVA_HOME"]=str(vm.parents[2])
os.environ.setdefault("JAVA_TOOL_OPTIONS","-Xmx768m -XX:ActiveProcessorCount=2")
spec=spec_from_file_location("support",here/"advanced-orekit.py")
o=module_from_spec(spec)
spec.loader.exec_module(o)
from org.orekit.frames import TopocentricFrame
from org.orekit.propagation.analytical import KeplerianPropagator

epoch=datetime(2024,4,14,tzinfo=timezone.utc)
stamp=lambda t:(epoch+timedelta(seconds=t)).isoformat().replace('+00:00','Z')
begin=o.AbsoluteDate(stamp(0),o.UTC)
frame=o.FramesFactory.getGCRF()
orbit=o.KeplerianOrbit(26450000.,.015,radians(55.),radians(26.),radians(74.),radians(44.),
    o.PositionAngleType.TRUE,frame,begin,o.MU)
sat=KeplerianPropagator(orbit)
earth=o.OneAxisEllipsoid(6378137.,1/298.257223563,o.ITRF)
sites={'Tromso':[69.65,18.96,8.], 'Dakar':[14.72,-17.47,22.],
       'Madrid':[40.42,-3.7,657.], 'Ottawa':[45.42,-75.69,70.]}
stations={k:TopocentricFrame(earth,o.GeodeticPoint(radians(lat),radians(lon),h),k)
          for k,(lat,lon,h) in sites.items()}
arc=o.Constants.ARC_SECONDS_TO_RADIANS
eop=[]
for day in range(-1,3):
    date=begin.shiftedBy(float(day*86400))
    pole=o.EOP.getPoleCorrection(date)
    eq=o.EQUINOX.getEquinoxNutationCorrection(date)
    cip=o.EOP.getNonRotatinOriginNutationCorrection(date)
    eop.append([int(epoch.timestamp()*1000)+day*86400000,o.EOP.getUT1MinusUTC(date),
                pole.getXp()/arc,pole.getYp()/arc,"OBS",eq[0]/arc,eq[1]/arc,cip[0]/arc,cip[1]/arc])
def components(v):
    return [v.getX(),v.getY(),v.getZ()]
def state(sec):
    pv=sat.getPVCoordinates(begin.shiftedBy(float(sec)),frame)
    return components(pv.getPosition())+components(pv.getVelocity())
cutoff=10800
end=14400
seed=439119
rng=random.Random(seed)
noise={'range':4.,'rangeRate':.025,'azimuth':.002,'elevation':.0015}
units={'range':'m','rangeRate':'m/s','azimuth':'deg','elevation':'deg'}
measurements=[]
expected=[]
counts={site:0 for site in sites}
for t in range(0,end+1,120):
    date=begin.shiftedBy(float(t))
    pv=sat.getPVCoordinates(date,frame)
    pos=pv.getPosition()
    for i,(key,station) in enumerate(stations.items()):
        el=degrees(station.getElevation(pos,frame,date))
        if el<8:
            continue
        counts[key]+=1
        d={'range':station.getRange(pos,frame,date),
           'rangeRate':station.getRangeRate(pv,frame,date),
           'azimuth':degrees(station.getAzimuth(pos,frame,date)),'elevation':el}
        for kind,value in d.items():
            sigma=noise[kind]
            bias=(i-2)*6. if kind=='range' else 0.
            calibration=.04 if kind=='rangeRate' else 0.
            outlier=0.
            if 3600<=t<=cutoff and len(measurements)%119==0:
                outlier=35*sigma
            y=value+bias+calibration+rng.gauss(0.,sigma)+outlier
            measurements.append(dict(utc=stamp(t),station='point:'+key,kind=kind,unit=units[kind],
                value=y,sigma=sigma,bias=calibration,biasSigma=16. if kind=='range' else 0.))
            expected.append(dict(truth=value,bias=bias,outlier=outlier))
data=dict(kind='Synthetic instantaneous geometric observables',version=Path(str(o.AbsoluteDate.class_.getProtectionDomain().getCodeSource().getLocation())).name,
          python=platform.python_version(),generator=sha256(Path(__file__).read_bytes()).hexdigest(),
          data=sha256(o.DATA.read_bytes()).hexdigest(),seed=seed,epoch=stamp(0),cutoff=stamp(cutoff),end=stamp(end),
          initial=state(0),final=state(end),atCutoff=state(cutoff),offset=[82.,-37.,65.,.012,-.02,.03],
          stations=sites,product=dict(measurements=measurements,eop=eop),expected=expected)
path=Path(sys.argv[1]) if len(sys.argv)>1 else here/'inputs/tracking-reference.json'
path.write_text(json.dumps(data,separators=(',',':'))+'\n',encoding='utf-8')
print(path,counts,len(measurements),sum(bool(e['outlier']) for e in expected))
