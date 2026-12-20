"""Offline fixture builder. The application never invokes Python or Orekit."""
import json
import sys
from pathlib import Path
from math import radians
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
utc = TimeScalesFactory.getUTC()
teme, gcrf = FramesFactory.getTEME(), FramesFactory.getGCRF()
base = AbsoluteDate('2025-01-01T00:00:00', utc)
axes = (Vector3D.PLUS_I, Vector3D.PLUS_J, Vector3D.PLUS_K)
def vector(v):
    return [v.getX(), v.getY(), v.getZ()]
cases = []
for name, a, ecc, inc in [('LEO',7000,.002,98),('GEO',42164,.0001,.02),('HEO',26560,.72,63.4)]:
    for i in range(12):
        date = base.shiftedBy(float(i * 86400 * 19))
        orbit = KeplerianOrbit(a*1000.,ecc,radians(inc),radians(270.),radians(93.),
                               radians(i*30.),PositionAngleType.TRUE,gcrf,date,3.986004418e14)
        pv = orbit.getPVCoordinates()
        # Rotate physical velocity as a free vector. Do not introduce frame spin.
        rot = gcrf.getStaticTransformTo(teme,date).getRotation()
        ref = {'GCRF':[vector(rot.applyTo(v)) for v in axes]}
        for frame, lof in [('LVLH', LOFType.LVLH_CCSDS),('RIC',LOFType.QSW),('VNB',LOFType.VNC)]:
            local = lof.rotationFromInertial(date,pv)
            ref[frame] = [vector(rot.applyTo(local.applyInverseTo(v))) for v in axes]
        cases.append(dict(regime=name,utc=str(date.toString(utc))+'Z',refs=ref,
                          position=vector(rot.applyTo(pv.getPosition()).scalarMultiply(.001)),
                          velocity=vector(rot.applyTo(pv.getVelocity()).scalarMultiply(.001))))
out = root/'validation'/'inputs'/'attitude-frames.json'
out.write_text(json.dumps(cases, separators=(',',':'), allow_nan=False)+'\n')
print(out, len(cases))
