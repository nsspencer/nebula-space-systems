"""Independent radiometric-range geometry fixtures with Orekit and SciPy."""
from pathlib import Path
from math import radians, cos, sin
from importlib.metadata import version
import json
import sys
import numpy as np
from scipy.optimize import brentq

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / '.orbital-cache' / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from org.orekit.bodies import GeodeticPoint, OneAxisEllipsoid
from org.orekit.frames import FramesFactory
from org.orekit.time import AbsoluteDate
from org.orekit.utils import Constants
from org.hipparchus.geometry.euclidean.threed import Vector3D

# Frame labels cancel. All ray and surface vectors share an Earth-fixed frame.
frame = FramesFactory.getGCRF()
earth = OneAxisEllipsoid(Constants.WGS84_EARTH_EQUATORIAL_RADIUS,
                        Constants.WGS84_EARTH_FLATTENING, frame)
rows = []
for lat,lon,h in ((0,0,420000),(36,175,817000),(-78,-140,1336000),(89.7,85,600000)):
    p = GeodeticPoint(radians(lat),radians(lon),float(h))
    origin = np.array(earth.transform(p).toArray())
    south = np.array(p.getSouth().toArray())
    nadir = np.array(p.getNadir().toArray())
    for tilt,height in ((0,0.),(.75,-45.),(3.,200.),(6.5,13.)):
        direction = nadir*cos(radians(tilt))+south*sin(radians(tilt))
        def geodetic(r):
            return earth.transform(Vector3D(*map(float,origin+r*direction)),frame,AbsoluteDate.J2000_EPOCH)
        distance = brentq(lambda d: geodetic(d).getAltitude()-height,h*.95,h*1.05,xtol=1e-8)
        measured=distance+2.57+12e-9*Constants.SPEED_OF_LIGHT/2
        corrected=measured-9e-9*Constants.SPEED_OF_LIGHT/2-2.32-.16-.11+.02
        result=geodetic(corrected)
        rows.append(dict(origin=origin.tolist(),direction=direction.tolist(),heightM=height,slantM=distance,
                         latitude=result.getLatitude(),longitude=result.getLongitude(),rawM=measured,
                         correctedM=corrected,retrievedM=geodetic(corrected).getAltitude()))
out=dict(orekit=version('orekit-jpype'),scipy=version('scipy'),rows=rows)
(HERE/'civil-altimeter-orekit.json').write_text(json.dumps(out,indent=2)+'\n',encoding='utf8')
print(out['orekit'],out['scipy'],len(rows))
