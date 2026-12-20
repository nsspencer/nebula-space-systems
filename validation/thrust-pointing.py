"""Generate fixed-inertial two-body finite-burn references. Run offline with the cached Orekit kit."""
from pathlib import Path
import sys, json
from math import radians
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'.orbital-cache'/'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.frames import FramesFactory, LOFType
from org.orekit.orbits import KeplerianOrbit, PositionAngleType, CartesianOrbit, OrbitType
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.hipparchus.geometry.euclidean.threed import Vector3D as V, Rotation, RotationConvention
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator
from org.orekit.propagation.numerical import NumericalPropagator
from org.orekit.propagation import SpacecraftState
from org.orekit.attitudes import LofOffset
from org.orekit.forces.maneuvers import ConstantThrustManeuver
setup_orekit_data(str(root/'.orbital-cache'/'orekit-data.zip'), False)
start = AbsoluteDate(2026,1,1,0,0,0.,TimeScalesFactory.getUTC())
frame = FramesFactory.getGCRF()
def xyz(v):
    return [v.getX(),v.getY(),v.getZ()]
def case(name,a,e,i,nu,direction,axis,secondary,roll,ref):
    orbit = CartesianOrbit(KeplerianOrbit(a*1000.,e,radians(i),.5,1.,radians(nu),
                           PositionAngleType.TRUE, frame,start,3.986004418e14))
    atol,rtol=NumericalPropagator.tolerances(1e-8,orbit,OrbitType.CARTESIAN)
    solver=NumericalPropagator(DormandPrince853Integrator(1e-6,5.,atol,rtol))
    solver.setOrbitType(OrbitType.CARTESIAN)
    solver.setInitialState(SpacecraftState(orbit).withMass(100.))
    force=V(*direction).normalize()
    solver.addForceModel(ConstantThrustManeuver(start.shiftedBy(30.),180.,3.,300.,
                         LofOffset(frame,LOFType.QSW),force,name))
    gen=solver.getEphemerisGenerator()
    solver.propagate(start.shiftedBy(400.))
    arc=gen.getGeneratedEphemeris()
    segment=dict(direction=direction,thrustAxis=axis,thrustSecondary=secondary,thrustRoll=roll,thrustReference=ref)
    rows=[]
    for t in [0,29.9,30,*range(35,210,5),209.99,210,210.1,300]:
        when=start.shiftedBy(float(t))
        state=arc.propagate(when)
        pv=state.getPVCoordinates(frame)
        row=dict(t=t,p=xyz(pv.getPosition().scalarMultiply(.001)),v=xyz(pv.getVelocity().scalarMultiply(.001)),mass=state.getMass())
        if 30<=t<210:
            rot=LOFType.QSW.transformFromInertial(when,pv).getRotation().revert()
            world=rot.applyTo(force)
            reference=rot.applyTo(dict(normal=V.PLUS_K,along=V.PLUS_J,nadir=V.MINUS_I)[ref])
            pair=Rotation(V(*axis),V(*secondary),world,reference)
            final=Rotation(world,radians(roll),RotationConvention.VECTOR_OPERATOR).applyTo(pair)
            row.update(force=xyz(world),axes=[xyz(final.applyTo(v)) for v in (V.PLUS_I,V.PLUS_J,V.PLUS_K)])
        rows.append(row)
    return dict(name=name,segment=segment,rows=rows)
cases=[
    case('LEO',7100,.02,51.6,30,[.3,1.,-.2],[1.,.1,.4],[.7,.2,1.],47.,'normal'),
    case('GEO',42164,.0001,.5,275,[0.,-1.,0.],[0.,1.,0.],[0.,0.,1.],-90.,'nadir'),
    case('HEO',26560,.72,63.4,-6,[1.,0.,1.],[0.,0.,-2.],[1.,0.,0.],152.,'along'),
    case('Retrograde',7000,.001,98,120,[0.,0.,1.],[-1.,0.,0.],[0.,1.,0.],0.,'nadir')]
path=root/'validation'/'inputs'/'thrust-pointing.json'
path.write_text(json.dumps(cases,allow_nan=False,separators=(',',':'))+'\n',encoding='utf8')
print(path,len(cases),sum(len(c['rows']) for c in cases))
