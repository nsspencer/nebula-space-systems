"""Generate an independent trajectory reference. Python and Orekit are development tools only.
The Java solver sees orbit/force definitions and no browser-computed states or results.
"""
from datetime import date, timedelta
from pathlib import Path
from math import radians
from hashlib import sha256
import json
import os
import sys
import time
import zipfile

root = Path(__file__).resolve().parents[1]
cache = root / '.orbital-cache'
sys.path.insert(0, str(cache / 'orekit'))
if sys.platform == 'win32' and not os.getenv('JAVA_HOME'):
    jvm = next(Path(os.getenv('ProgramFiles')).glob('Java/jdk-*/bin/server/jvm.dll'), None)
    if jvm:
        os.environ['JAVA_HOME'] = str(jvm.parents[2])
import orekit_jpype
orekit_jpype.initVM(vmargs='-Xmx640m,-XX:ActiveProcessorCount=2')
from orekit_jpype.pyhelpers import setup_orekit_data
from jpype import JDouble, JArray
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.orekit.utils import LoveNumbers, PVCoordinates
from org.orekit.bodies import CelestialBodyFactory, OneAxisEllipsoid, GeodeticPoint
from org.orekit.frames import FramesFactory, LOFType, TopocentricFrame
from org.orekit.orbits import CartesianOrbit, KeplerianOrbit, OrbitType, PositionAngleType
from org.orekit.propagation.numerical import NumericalPropagator
from org.orekit.propagation import SpacecraftState
from org.orekit.attitudes import LofOffset
from org.orekit.models.earth.atmosphere.data import CssiSpaceWeatherData
from org.orekit.models.earth.atmosphere import NRLMSISE00
from org.orekit.forces.gravity import ThirdBodyAttraction, HolmesFeatherstoneAttractionModel, Relativity, SolidTides
from org.orekit.forces.gravity.potential import GravityFieldFactory, TideSystem
from org.orekit.forces.drag import DragForce, IsotropicDrag
from org.orekit.forces.radiation import IsotropicRadiationSingleCoefficient, SolarRadiationPressure
from org.orekit.forces.maneuvers import ConstantThrustManeuver
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator
from org.hipparchus.geometry.euclidean.threed import Vector3D

mode = sys.argv[1] if len(sys.argv)>1 else 'plan'
assert mode in ['plan','once','trim','contacts']
output = root / 'output' / 'Meridian-Orbit'
output.mkdir(parents=True,exist_ok=True)
data = cache / 'meridian-campaign' / mode
data.mkdir(parents=True,exist_ok=True)
hashes = {}
with zipfile.ZipFile(cache / 'orekit-data.zip') as z:
    for name in ['tai-utc.dat','lnxp1990.440']:
        raw=z.read(next(f for f in z.namelist() if f.endswith('/'+name)))
        (data/name).write_bytes(raw)
        hashes[name]=sha256(raw).hexdigest()
# Use a local constant-flux and Ap series to match the scenario. Deliberately
# omit measured EOP in this comparison, as in the forecast configuration.
def cssi(d):
    return d.strftime('%Y %m %d')+' 2636 10'+' 10'*8+'  80'+'   4'*9+' 0.0 0  50 150.0 0'+' 150.0'*5
lines=[cssi(date(2026,11,1)+timedelta(days=d)) for d in range(500)]
(data/'SpaceWeather-All-v1.2.txt').write_text('BEGIN OBSERVED\n'+'\n'.join(lines[:-4])+
    '\nEND OBSERVED\nBEGIN DAILY_PREDICTED\n'+'\n'.join(lines[-4:-1])+
    '\nEND DAILY_PREDICTED\nBEGIN MONTHLY_FIT\n'+lines[-1]+'\nEND MONTHLY_FIT\n')
setup_orekit_data(str(data), False)
utc=TimeScalesFactory.getUTC()
start=AbsoluteDate('2026-12-15T00:00:00.000',utc)
teme=FramesFactory.getTEME()
fixed=FramesFactory.getGTOD(False)
frame=FramesFactory.getGCRF()
mu=398600441800000.
surface=OneAxisEllipsoid(6378137.,1/298.257223563,fixed)
def contacts(day):
    sites=json.loads((root/'output'/'Meridian-Month'/'ground-data.json').read_text(encoding='utf8'))['stations']
    masks=[(TopocentricFrame(surface,GeodeticPoint(radians(s['latDeg']),radians(s['lonDeg']),s['heightKm']*1000.),s['id']),
            radians(s['maskDeg'])) for s in sites]
    values=[]
    for t,x,y,z,_ in day:
        p=Vector3D(x,y,z)
        instant=start.shiftedBy(float(t))
        values.append(sum(1<<i for i,(frame,mask) in enumerate(masks) if frame.getElevation(p,fixed,instant)>=mask))
    (output/'orekit-mask.json').write_text(json.dumps({'ids':[s['id'] for s in sites],'values':values}))
if mode=='contacts':
    contacts(json.loads((output/'orekit-day.json').read_text()))
    sys.exit(0)
sun=CelestialBodyFactory.getSun()
moon=CelestialBodyFactory.getMoon()
weather=CssiSpaceWeatherData(CssiSpaceWeatherData.DEFAULT_SUPPORTED_NAMES)
assert (weather.getDailyFlux(start),weather.getAverageFlux(start),weather.getAp(start)[0])==(150.,150.,4.)
atmosphere=NRLMSISE00(weather,sun,surface,utc).withSwitch(9,1).withLocalSolarTimeMode(NRLMSISE00.LocalSolarTimeMode.MEAN)
gravity_file=root/'validation'/'inputs'/'egm96-12.txt'
hashes[gravity_file.name]=sha256(gravity_file.read_bytes()).hexdigest()
c,s=([[0.]*(i+1) for i in range(9)] for _ in range(2))
c[0][0]=1.
for line in gravity_file.read_text().splitlines():
    if line and not line.startswith('#'):
        degree,order,x,y=line.split()
        i,j=int(degree),int(order)
        if i<=8:
            c[i][j],s[i][j]=float(x),float(y)
mat=JArray(JDouble,2)
harmonics=GravityFieldFactory.getNormalizedProvider(6378136.3,mu,TideSystem.TIDE_FREE,mat(c),mat(s))
# Radial displacement response is restricted to degree two to match the
# browser's common elastic Love coefficient. No pole/ocean tidal loading.
zero=mat([[0.]*(i+1) for i in range(5)])
love=LoveNumbers(mat([[0.],[0.,0.],[.3,.3,.3],[0.]*4,[0.]*5]),zero,zero)
tides=SolidTides(fixed,6378136.3,mu,TideSystem.TIDE_FREE,love,sun,moon)
# Meridian 01 starts in its defined circular 550 km TEME orbit.
nominal=KeplerianOrbit(6928137.,0.,radians(52),0.,radians(79),radians(348),PositionAngleType.MEAN,teme,start,mu)
def dated_pv(pv,t,source,destination):
    # TEME position components follow a moving frame. Some of the supplied
    # frame providers return rotations with a zero rate. Differentiate the
    # independent Orekit position transform for a full coordinate derivative.
    now=source.getStaticTransformTo(destination,t)
    def rotated(s):
        return source.getStaticTransformTo(destination,t.shiftedBy(s)).transformPosition(pv.getPosition())
    h=120.
    rate=Vector3D(1./(12*h),rotated(-2*h),-8./(12*h),rotated(-h),
                  8./(12*h),rotated(h),-1./(12*h),rotated(2*h))
    return PVCoordinates(now.transformPosition(pv.getPosition()),now.transformVector(pv.getVelocity()).add(rate))
orbit=CartesianOrbit(dated_pv(nominal.getPVCoordinates(),start,teme,frame),frame,start,mu)
atol,rtol=NumericalPropagator.tolerances(1e-8,orbit,OrbitType.CARTESIAN)
solver=NumericalPropagator(DormandPrince853Integrator(1e-6,75.,atol,rtol))
solver.setOrbitType(OrbitType.CARTESIAN)
solver.setInitialState(SpacecraftState(orbit).withMass(9.96))
light=SolarRadiationPressure(149597870700.,4.56e-6,sun,surface,IsotropicRadiationSingleCoefficient(.4,1.3))
for force in [HolmesFeatherstoneAttractionModel(fixed,harmonics),ThirdBodyAttraction(sun),ThirdBodyAttraction(moon),
              tides,Relativity(mu),DragForce(atmosphere,IsotropicDrag(.15,2.2)),light]:
    solver.addForceModel(force)
# In QSW the spacecraft y-axis is the transverse (forward) direction.
for t,axis,name in [(2490.,Vector3D.PLUS_J,'raise'),(8229.,Vector3D.MINUS_J,'return')][:['plan','once','trim'].index(mode)]:
    solver.addForceModel(ConstantThrustManeuver(start.shiftedBy(t),30.,.05,225.,LofOffset(frame,LOFType.QSW),axis,name))
t0=time.monotonic()
record={'mode':mode,'orekit':str(FramesFactory.class_.getProtectionDomain().getCodeSource().getLocation()).split('/')[-1],
        'sha256':hashes,'maxStepS':75.,'positionToleranceM':1e-8,'rows':[]}
sample_day=mode=='plan'
generator=solver.getEphemerisGenerator() if sample_day else None
for day in [0,1,3,7,30,90,180,365]:
    state=solver.propagate(start.shiftedBy(day*86400.)) if day else solver.getInitialState()
    pv=dated_pv(state.getPVCoordinates(),state.getDate(),frame,teme)
    terrestrial=state.getPVCoordinates(fixed)
    row={'day':day,'massKg':state.getMass(),'p':list(pv.getPosition().toArray()),'vel':list(pv.getVelocity().toArray()),
         'position':list(terrestrial.getPosition().toArray()),'velocity':list(terrestrial.getVelocity().toArray())}
    record['rows'].append(row)
    (output/('orekit-'+mode+'.json')).write_text(json.dumps(record,indent=2))
    print(mode,day,round(time.monotonic()-t0,2),row['massKg'],flush=True)
    if sample_day and day==1:
        ephemeris=generator.getGeneratedEphemeris()
        first=[]
        for i in range(0,86401,10):
            sample=ephemeris.propagate(start.shiftedBy(float(i)))
            first.append([i,*sample.getPVCoordinates(fixed).getPosition().toArray(),light.getLightingRatio(sample)])
        (output/'orekit-day.json').write_text(json.dumps(first,separators=(',',':')))
        solver.clearEphemerisGenerators()
        contacts(first)
