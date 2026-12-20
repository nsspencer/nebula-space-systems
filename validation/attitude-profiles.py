"""Offline comparisons for named laws. No Python in browser execution."""
import json, sys
from math import radians, degrees, sin, cos
from pathlib import Path
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / '.orbital-cache' / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.frames import FramesFactory as F
from org.orekit.bodies import CelestialBodyFactory, OneAxisEllipsoid
from org.orekit.orbits import KeplerianOrbit, PositionAngleType
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.orekit.utils import IERSConventions, Constants
from org.hipparchus.geometry.euclidean.threed import Vector3D as V, Rotation
setup_orekit_data(str(root / '.orbital-cache' / 'orekit-data.zip'), False)
utc, iers = TimeScalesFactory.getUTC(), IERSConventions.IERS_2010
teme, fixed, inertial = F.getTEME(), F.getITRF(iers, True), F.getGCRF()
earth = OneAxisEllipsoid(Constants.WGS84_EARTH_EQUATORIAL_RADIUS,
                         Constants.WGS84_EARTH_FLATTENING, fixed)
solar = CelestialBodyFactory.getSun()
history, old = F.getEOPHistory(iers,True), F.getEOPHistory(IERSConventions.IERS_1996,True)
base = AbsoluteDate('2024-03-20T00:00:00',utc)
rows = []
for day in range(-1, 3):
    at = base.shiftedBy(86400.*day)
    assert history.getStartDate().isBefore(at) and history.getEndDate().isAfter(at)
    pole = history.getPoleCorrection(at)
    angles = [pole.getXp(),pole.getYp(),*old.getEquinoxNutationCorrection(at),
              *history.getNonRotatinOriginNutationCorrection(at)]
    x,y,*nut = [degrees(x)*3600 for x in angles]
    rows.append([at.toDate(utc).getTime(),history.getUT1MinusUTC(at),x,y,'OBS',*nut])

def xyz(v):
    return [v.getX(),v.getY(),v.getZ()]

X,Y,Z = V.PLUS_I,V.PLUS_J,V.PLUS_K
cases = []
for regime, a, ecc, inc in [('LEO',7000,.015,53),('GEO',42164,.0001,.02),
                             ('HEO',26560,.72,63.4),('retrograde',7150,.03,98.6)]:
    for i in range(12):
        date = base.shiftedBy(3600.+7200.*i)
        orbit = KeplerianOrbit(a*1000.,ecc,radians(inc),radians(i*30.),radians(93.),
                               radians(i*30.),PositionAngleType.TRUE,inertial,date,3.986004418e14)
        pv = orbit.getPVCoordinates()
        p,v = pv.getPosition(),pv.getVelocity()
        def rot(frame,dt=0.):
            return inertial.getStaticTransformTo(frame,date.shiftedBy(dt)).getRotation()
        def rate(frame):
            # Differentiate coordinate motion including pole, frame and UT1 rates.
            def q(dt):
                return rot(frame,dt).applyTo(p.add(v.scalarMultiply(dt)))
            return V(1./12,q(-2.),-8./12,q(-1.),8./12,q(1.),-1./12,q(2.))
        rf,rt = rot(fixed),rot(teme)
        track = rf.applyInverseTo(rate(fixed))
        sun = solar.getPosition(date,inertial)
        s,h,d = sun.subtract(p),pv.getMomentum(),p.negate()
        limb = earth.pointOnLimb(rf.applyTo(p),rf.applyTo(sun))
        n = rf.applyInverseTo(earth.transform(limb,fixed,date).getZenith())
        eps = radians(84381.448/3600)
        pole = rot(F.getEME2000()).applyInverseTo(V(0.,-sin(eps),cos(eps)))
        reference = {}
        for key, first, second in [('lvlh',d,v),('ecf',d,track),('nadirNormal',d,h),('yaw',d,s),
                ('groundRadial',track,p),('groundNadir',track,d),('velocity',v,d),('velocitySun',v,s),
                ('sunNadir',s,d),('sunEcliptic',s,pole),('sunPole',s,Z),('sunLimb',s,n),
                ('sunPlane',s,h.crossProduct(s))]:
            pair = (Z,X) if key in ('lvlh','ecf','nadirNormal','yaw') else (X,Z)
            q = Rotation(*pair,first,second)
            reference[key] = [xyz(rt.applyTo(q.applyTo(axis))) for axis in (X,Y,Z)]
        cases.append(dict(regime=regime, t=date.toDate(utc).getTime(), refs=reference,
            p=xyz(rt.applyTo(p).scalarMultiply(.001)), v=xyz(rt.applyTo(v).scalarMultiply(.001)),
            velocity=xyz(rate(teme).scalarMultiply(.001)),sun=xyz(rt.applyTo(sun).scalarMultiply(.001)),
            track=xyz(rt.applyTo(track).scalarMultiply(.001))))
out = root/'validation'/'inputs'/'attitude-profiles.json'
out.write_text(json.dumps(dict(eop=rows,cases=cases),separators=(',',':'),allow_nan=False)+'\n')
print(out, len(cases))
