"""Independent civil inspector rendezvous. Run separately from the application.
Orekit evaluates both orbits and impulse frames. A three-variable root solve
hits the laboratory position, followed by a direct arrival velocity match.
"""
from pathlib import Path
from math import exp, radians
from importlib.metadata import version
import json
import sys
import numpy as np
from scipy.optimize import root

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / '.orbital-cache' / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from org.orekit.time import AbsoluteDate
from org.orekit.frames import FramesFactory
from org.orekit.orbits import KeplerianOrbit, CartesianOrbit, PositionAngleType
from org.orekit.utils import PVCoordinates
from org.hipparchus.geometry.euclidean.threed import Vector3D

MU = 3.986004418e14
RADIUS = 6378137.
TOF = 1800.
EPOCH = AbsoluteDate.J2000_EPOCH
FRAME = FramesFactory.getGCRF()
# Homogeneous central gravity. Both solvers start with identical axes and use
# only elapsed seconds. The epoch and the name of the inertial axes cancel.
def initial(height_m, anomaly_deg):
    orbit = KeplerianOrbit(RADIUS + height_m, 0., radians(51.6), 0., radians(100.),
                           radians(anomaly_deg), PositionAngleType.MEAN, FRAME, EPOCH, MU)
    return orbit.getPVCoordinates()

def vector(v):
    return np.array([v.getX(), v.getY(), v.getZ()])

def basis(pv):
    radial = pv.getPosition().normalize()
    normal = pv.getMomentum().normalize()
    along = normal.crossProduct(radial)
    return np.array([vector(x) for x in (radial, along, normal)])

def propagate(state, seconds):
    return CartesianOrbit(state, FRAME, EPOCH, MU).shiftedBy(float(seconds)).getPVCoordinates()

service = initial(540000., 0.)
lab = propagate(initial(550000., .1), TOF)
def departure(ric):
    dv = Vector3D(*[float(v) for v in ric @ basis(service)])
    return PVCoordinates(service.getPosition(), service.getVelocity().add(dv))

def miss(ric):
    return vector(propagate(departure(ric), TOF).getPosition().subtract(lab.getPosition()))

result = root(miss, np.zeros(3), tol=1e-10)
assert np.linalg.norm(miss(result.x)) < 1e-6, result.message
arc = departure(result.x)
arrival = propagate(arc, TOF)
brake = basis(arrival) @ vector(lab.getVelocity().subtract(arrival.getVelocity()))
dv = np.linalg.norm(result.x) + np.linalg.norm(brake)
def pv(state):
    return np.concatenate([vector(state.getPosition()), vector(state.getVelocity())]).tolist()

doc = dict(orekitJPype=version('orekit-jpype'),initialMassKg=100,ispSeconds=310,coastSeconds=TOF,
           departureRICHatMps=result.x.tolist(),arrivalRICHatMps=brake.tolist(),
           deltaVMps=dv,finalMassKg=100.*exp(-dv/(9.80665*310.)),
           midpointSI=pv(propagate(arc, TOF/2)),targetSI=pv(lab),
           rootErrorM=np.linalg.norm(miss(result.x)))
(HERE/'inputs'/'mission-rendezvous.json').write_text(json.dumps(doc,indent=2,allow_nan=False)+'\n')
print(doc)
