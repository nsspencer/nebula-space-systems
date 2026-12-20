"""Independent civil deck pose and phase centre fixture. No browser dependency."""
from pathlib import Path
from math import radians
from importlib.metadata import version
import json
import sys
import numpy as np
from scipy.spatial.transform import Rotation
from scipy.spatial import geometric_slerp

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / '.orbital-cache' / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from org.orekit.bodies import GeodeticPoint, OneAxisEllipsoid
from org.orekit.frames import FramesFactory
from org.orekit.utils import Constants

# The coefficients are Earth-fixed. No inertial transformations are used.
earth = OneAxisEllipsoid(Constants.WGS84_EARTH_EQUATORIAL_RADIUS,
                        Constants.WGS84_EARTH_FLATTENING, FramesFactory.getGCRF())
def u(lon, lat):
    return np.array(GeodeticPoint(radians(lat),radians(lon),0.).getZenith().toArray())
a,b = u(179.94,17.1),u(-179.95,17.13)

def state(t):
    f = t/1800
    x,y,z = geometric_slerp(a,b,f)
    point = GeodeticPoint(np.arcsin(z),np.arctan2(y,x),5+f)
    origin = np.array(earth.transform(point).toArray())
    ned = np.column_stack([p.toArray() for p in (point.getNorth(),point.getEast(),point.getNadir())])
    # Intrinsic yaw/pitch/roll. Heading follows the short arc through north.
    attitude = Rotation.from_euler('ZYX',[-10+20*f,3-5*f,-5+11*f],degrees=True)
    frd = ned @ attitude.as_matrix()
    return frd.T,origin+frd @ [4.2,-1.3,-12.]

rows=[]
for t in (30,150,490,820,925,1040,1510,1720):
    axes,pos=state(t)
    vel=(state(t+.05)[1]-state(t-.05)[1])/.1
    rows.append(dict(t=t,axes=axes.tolist(),positionM=pos.tolist(),velocityMps=vel.tolist()))
out=dict(orekit=version('orekit-jpype'),scipy=version('scipy'),rows=rows)
(HERE/'mobile-platform-orekit.json').write_text(json.dumps(out,indent=2)+'\n',encoding='utf8')
print(out['orekit'],out['scipy'],len(rows))
