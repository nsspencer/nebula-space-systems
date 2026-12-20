"""Build independent join rates. Offline validation only, never used at runtime."""
import json
import sys
from math import degrees, radians
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / '.orbital-cache' / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.frames import FramesFactory, LOFType
from org.orekit.orbits import KeplerianOrbit, PositionAngleType
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.hipparchus.geometry.euclidean.threed import Vector3D
setup_orekit_data(str(root / '.orbital-cache' / 'orekit-data.zip'), False)
base = AbsoluteDate('2025-01-01T00:00:00', TimeScalesFactory.getUTC())
axes = (Vector3D.PLUS_I, Vector3D.PLUS_J, Vector3D.PLUS_K)
def xyz(v):
    return [v.getX(), v.getY(), v.getZ()]

cases = []
for name, a, ecc, inc in [('LEO',7000,.002,98),('GEO',42164,.0001,.02),('HEO',26560,.72,63.4)]:
    for anomaly in [0., 39., 140., 180., 320.]:
        orbit = KeplerianOrbit(a*1000.,ecc,radians(inc),radians(270.),radians(93.),
            radians(anomaly),PositionAngleType.TRUE,FramesFactory.getGCRF(),base,3.986004418e14)
        inputs, truth = {}, {}
        for stamp in (50000,90000):
            for offset in range(5):
                time = stamp + (125*offset if stamp == 50000 else -1-125*offset)
                pv = orbit.shiftedBy(time/1000.).getPVCoordinates()
                inputs[time] = dict(p=xyz(pv.getPosition()),v=xyz(pv.getVelocity()))
            state = orbit.shiftedBy(stamp/1000.)
            # Use complete PVA for the rotating reference, independently
            # from the positions/velocities supplied at the stencil times.
            x = LOFType.LVLH_CCSDS.transformFromInertial(state.getDate(), state.getPVCoordinates())
            truth[stamp] = dict(axes=[xyz(x.getRotation().applyInverseTo(e)) for e in axes],
                rate=list(map(degrees,xyz(x.getRotationRate()))),
                acceleration=list(map(degrees,xyz(x.getRotationAcceleration()))))
        cases.append(dict(regime=name,anomaly=anomaly,samples=inputs,truth=truth))
out = root/'validation'/'inputs'/'attitude-handoff.json'
out.write_text(json.dumps(cases, separators=(',',':'), allow_nan=False)+'\n')
print(out,len(cases),cases[-1]['truth'][50000])
