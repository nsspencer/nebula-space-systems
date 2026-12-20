"""Build independent Orekit GNSS attitude regression samples, offline only."""
import json, sys
from math import radians, degrees, sin, cos, sqrt
from pathlib import Path
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / '.orbital-cache' / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.frames import FramesFactory as F
from org.orekit.bodies import CelestialBodyFactory
from org.orekit.orbits import CartesianOrbit
from org.orekit.propagation.analytical import KeplerianPropagator
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.orekit.gnss.attitude import GPSBlockIIA, GPSBlockIIF, GPSBlockIIR, Galileo
from org.orekit.utils import PVCoordinates
from org.hipparchus.geometry.euclidean.threed import Vector3D as V
setup_orekit_data(str(root / '.orbital-cache' / 'orekit-data.zip'), False)
utc,frame=TimeScalesFactory.getUTC(),F.getGCRF()
date=AbsoluteDate('2024-03-20T12:00:00',utc)
sun=CelestialBodyFactory.getSun()
s=sun.getPosition(date,frame).normalize()
tangent=V.PLUS_K.crossProduct(s).normalize()
pole=s.crossProduct(tangent)
def vec(v):
    return [v.getX(),v.getY(),v.getZ()]
mu=3.986004418e14
out=[]
args=[date.shiftedBy(-86400.),date.shiftedBy(86400.),sun,frame]
for kind,model,params in [('gpsIIR',GPSBlockIIR,[radians(.2)]),('gpsIIF',GPSBlockIIF,[radians(.11),radians(-.5)]),
                         ('gpsIIA',GPSBlockIIA,[radians(.13),radians(.5)]),('galileoIOV',Galileo,[Galileo.DEFAULT_YAW_RATE])]:
    radius=29600000. if kind=='galileoIOV' else 26560000.
    for beta in [-8.,-1.,1.,8.]:
        for side in [-1.,1.]:
            r=V(cos(radians(beta)),s,-sin(radians(beta)),pole).scalarMultiply(side*radius)
            v=tangent.scalarMultiply(side*sqrt(mu/radius))
            traj=KeplerianPropagator(CartesianOrbit(PVCoordinates(r,v),frame,date,mu))
            provider=model(*params,*args)
            points=[]
            for offset in range(-3000,3001,30):
                at=date.shiftedBy(float(offset))
                orient=provider.getAttitude(traj,at,frame).getRotation()
                points.append([offset,*vec(orient.applyInverseTo(V.PLUS_I))])
            out.append(dict(kind=kind,beta=beta,night=side<0,p=vec(r.scalarMultiply(.001)),v=vec(v.scalarMultiply(.001)),points=points))
ephem=[ [t,*vec(sun.getPosition(date.shiftedBy(float(t)),frame).scalarMultiply(.001))] for t in range(-18000,18001,60)]
dest=root/'validation'/'inputs'/'navigation-yaw.json'
dest.write_text(json.dumps(dict(cases=out,sun=ephem),allow_nan=False,separators=(',',':'))+'\n')
print(dest,len(out))

# Earth orientation for the second, independently selected CODE comparison day.
from org.orekit.utils import IERSConventions
iers = IERSConventions.IERS_2010
history, old = F.getEOPHistory(iers,True), F.getEOPHistory(IERSConventions.IERS_1996,True)
base = AbsoluteDate('2024-03-23T00:00:00',utc)
rows = []
for day in range(-1, 3):
    at = base.shiftedBy(86400.*day)
    assert history.getStartDate().isBefore(at) and history.getEndDate().isAfter(at)
    pole = history.getPoleCorrection(at)
    angles = [pole.getXp(),pole.getYp(),*old.getEquinoxNutationCorrection(at),
              *history.getNonRotatinOriginNutationCorrection(at)]
    x,y,*nut = [degrees(x)*3600 for x in angles]
    rows.append([at.toDate(utc).getTime(),history.getUT1MinusUTC(at),x,y,'OBS',*nut])

(root/'validation'/'inputs'/'yaw-eop83.json').write_text(json.dumps(dict(eop=rows))+'\n')
