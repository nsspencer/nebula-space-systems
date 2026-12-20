"""Keplerian motion, IAU Moon axes, body ephemerides and independent geometric contacts."""
import json, os, sys
from pathlib import Path
from math import radians, degrees
from hashlib import sha256
from functools import lru_cache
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
from org.orekit.propagation.analytical import KeplerianPropagator
from org.hipparchus.geometry.euclidean.threed import Vector3D
from org.orekit.frames import TopocentricFrame
from org.orekit.utils import OccultationEngine
from org.orekit.utils import AbsolutePVCoordinates

policy=here/'inputs/lunar-policy.json'
p=json.loads(policy.read_text())
begin=o.AbsoluteDate(p['epoch'],o.UTC)
gcrf=o.FramesFactory.getGCRF()
fixed=o.MOON.getBodyOrientedFrame()
surface=o.OneAxisEllipsoid(p['moonRadiusKm']*1000.,0.,fixed)
config=p['orbit']
moon=KeplerianPropagator(o.KeplerianOrbit(config['axisKm']*1000.,float(config['eccentricity']),
    *[radians(config[k]) for k in ['inclinationDeg','periDeg','nodeDeg','meanDeg']],
    o.PositionAngleType.MEAN,gcrf,begin,p['lunarMuKm3s2']*1e9))
cfg=p['relay']
relay=KeplerianPropagator(o.KeplerianOrbit(cfg['semiMajorAxisKm']*1000.,float(cfg['eccentricity']),
    *[radians(cfg[k]) for k in ['inclination','argument','raan','anomaly']],
    o.PositionAngleType.MEAN,o.TEME,begin,o.MU))
date=begin.shiftedBy(900.)
sub=surface.transform(moon.getPosition(date,gcrf).add(o.MOON.getPosition(date,gcrf)),gcrf,date)
lat,lon=round(degrees(sub.getLatitude())),round(degrees(sub.getLongitude()))
site=TopocentricFrame(surface,o.GeodeticPoint(radians(lat),radians(lon),0.),'reference')
shadow=OccultationEngine(o.SUN,p['sunRadiusKm']*1000.,surface)
def vec(v):return [v.getX()/1000,v.getY()/1000,v.getZ()/1000]
@lru_cache(maxsize=16384)
def row(t):
    date=begin.shiftedBy(float(t))
    relative=moon.getPosition(date,gcrf)
    center=o.MOON.getPosition(date,gcrf)
    earth=relative.add(center)
    r=relay.getPosition(date,gcrf)
    pteme=gcrf.getStaticTransformTo(o.TEME,date).transformPosition(earth)
    ground=surface.transform(earth,gcrf,date)
    pv=AbsolutePVCoordinates(gcrf,date,earth,Vector3D.ZERO,Vector3D.ZERO)
    angles=shadow.angles(o.SpacecraftState(pv))
    outer=degrees(angles.getSeparation()-angles.getLimbRadius()-angles.getOccultedApparentRadius())
    inner=degrees(angles.getSeparation()-angles.getLimbRadius()+angles.getOccultedApparentRadius())
    sight=not (obstructed(earth,r,p['earthRadiusKm']*1000.) or obstructed(relative,r.subtract(center),p['moonRadiusKm']*1000.))
    return dict(moonRelative=vec(relative),earthGcrf=vec(earth),earthTeme=vec(pteme),stationGcrf=vec(site.getPosition(date,gcrf)),
        relayGcrf=vec(r),latitudeDeg=degrees(ground.getLatitude()),longitudeDeg=degrees(ground.getLongitude()),
        relayRangeKm=earth.distance(r)/1000.,stationElevationDeg=degrees(site.getElevation(earth,gcrf,date)),
        sunMarginDeg=outer,umbraMarginDeg=inner,sight=sight)
def obstructed(a,b,radius):
    d=b.subtract(a)
    q=-Vector3D.dotProduct(a,d)/d.getNormSq()
    return 0<=q<=1 and Vector3D.crossProduct(a,b).getNorm()/d.getNorm()<=radius
end=3600*p['hours']
def contacts(pred):
    events=[]
    previous=pred(row(0.))
    step=p['searchSeconds']
    for t in range(step,end+1,step):
        current=pred(row(float(t)))
        if current!=previous:
            left,right=float(t-step),float(t)
            while right-left>.0001:
                middle=(left+right)/2
                if pred(row(middle))==previous:left=middle
                else:right=middle
            events.append([right,current])
        previous=current
    return events
events=dict(station=contacts(lambda r:r['stationElevationDeg']>=p['mask']),
            relay=contacts(lambda r:r['sight']),shadow=contacts(lambda r:r['sunMarginDeg']<=0),
            umbra=contacts(lambda r:r['umbraMarginDeg']<=0))
data=dict(version=Path(str(o.AbsoluteDate.class_.getProtectionDomain().getCodeSource().getLocation())).name,
          policy=sha256(policy.read_bytes()).hexdigest(),generator=sha256(Path(__file__).read_bytes()).hexdigest(),
          archive=sha256(o.DATA.read_bytes()).hexdigest(),station=dict(latitudeDeg=lat,longitudeDeg=lon,heightKm=0),
          samples=[[i,row(float(i))] for i in range(0,end+1,p['stepSeconds'])],events=events)
path=Path(sys.argv[1]) if len(sys.argv)>1 else here/'inputs/lunar-reference.json'
path.write_text(json.dumps(data,separators=(',',':'))+'\n',encoding='utf-8')
print(path,lat,lon,{k:len(v) for k,v in events.items()})
