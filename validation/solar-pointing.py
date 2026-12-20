"""Offline solar sight reference with Orekit ICRF PV and photon four-momentum."""
from pathlib import Path
import sys, json
from math import radians, sqrt
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'.orbital-cache'/'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.frames import FramesFactory as F
from org.orekit.bodies import CelestialBodyFactory
from org.orekit.orbits import KeplerianOrbit, PositionAngleType
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.hipparchus.geometry.euclidean.threed import Vector3D as V
from org.orekit.utils import Constants
setup_orekit_data(str(root/'.orbital-cache'/'orekit-data.zip'), False)
utc = TimeScalesFactory.getUTC()
gcrf,icrf,teme = F.getGCRF(),F.getICRF(),F.getTEME()
sun,earth = CelestialBodyFactory.getSun(),CelestialBodyFactory.getEarth()
c = Constants.SPEED_OF_LIGHT
def xyz(v):
    return [v.getX(),v.getY(),v.getZ()]
def sample(orbit,dt):
    o=orbit.shiftedBy(float(dt))
    when=o.getDate()
    sc=o.getPVCoordinates()
    planet=earth.getPVCoordinates(when,icrf)
    observer=planet.getPosition().add(sc.getPosition())
    velocity=planet.getVelocity().add(sc.getVelocity())
    geom=sun.getPosition(when,icrf).subtract(observer)
    delay=geom.getNorm()/c
    for _ in range(6):
        incoming=observer.subtract(sun.getPosition(when.shiftedBy(-delay),icrf))
        delay=incoming.getNorm()/c
    # Resolve a photon into components along and normal to the boost.
    # Transform only the parallel component. Photon energy is 1 in c=1 units.
    k=incoming.normalize()
    axis=velocity.normalize()
    par=axis.dotProduct(k)
    perp=k.subtract(axis.scalarMultiply(par))
    b=velocity.getNorm()/c
    apparent=perp.add(axis.scalarMultiply((par-b)/sqrt(1-b*b))).normalize().negate()
    transform=gcrf.getStaticTransformTo(teme,when).getRotation()
    rot=lambda v:xyz(transform.applyTo(v))
    return dict(t=when.toDate(utc).getTime(),p=rot(sc.getPosition().scalarMultiply(.001)),
        v=rot(sc.getVelocity().scalarMultiply(.001)),lightTime=delay,geometric=rot(geom.normalize()),
        apparent=rot(apparent),inertial=xyz(apparent))
rows=[]
for day in ['2016-06-20','2024-03-20','2026-12-21','2031-09-23']:
    for i,(regime,a,e,inc) in enumerate([('LEO',6950,.01,51.6),('GEO',42164,.001,.01),
        ('HEO',26560,.72,63.4),('SSO',7150,.002,98.6),('lunar distance',384400,.04,28)]):
        for j in range(4):
            date=AbsoluteDate(day+'T00:00:00.000',utc).shiftedBy(2000.123+j*20977.067+i*98.211)
            o=KeplerianOrbit(a*1000.,e,radians(inc),radians(270.),radians(i*48.),
                radians(j*90.),PositionAngleType.TRUE,gcrf,date,3.986004418e14)
            rows.append(dict(regime=regime,samples=[sample(o,dt) for dt in [-1.,0.,1.]]))
out=root/'validation'/'inputs'/'solar-pointing.json'
out.write_text(json.dumps(rows,separators=(',',':'),allow_nan=False)+'\n')
print(out,len(rows))
