"""Force-removal diagnosis for the unburned December 2026 archive.
Standalone Orekit reference. Shares only the stated initial conditions, EGM
coefficients and scale parameters with Studio. Keep archival outputs untouched.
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
from org.orekit.bodies import CelestialBodyFactory, OneAxisEllipsoid
from org.orekit.frames import FramesFactory
from org.orekit.orbits import CartesianOrbit, KeplerianOrbit, OrbitType, PositionAngleType
from org.orekit.propagation.numerical import NumericalPropagator
from org.orekit.propagation import SpacecraftState
from org.orekit.models.earth.atmosphere.data import CssiSpaceWeatherData
from org.orekit.models.earth.atmosphere import NRLMSISE00
from org.orekit.forces.gravity import ThirdBodyAttraction, HolmesFeatherstoneAttractionModel, Relativity, SolidTides
from org.orekit.forces.gravity.potential import GravityFieldFactory, TideSystem
from org.orekit.forces.drag import DragForce, IsotropicDrag
from org.orekit.forces.radiation import IsotropicRadiationSingleCoefficient, SolarRadiationPressure
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator
from org.hipparchus.geometry.euclidean.threed import Vector3D


annual='--annual' in sys.argv
simple='--simple' in sys.argv
adaptive='--adaptive' in sys.argv
quick='--quick' in sys.argv
continuous='--continuous' in sys.argv
deep='--deep' in sys.argv
split='--daily' in sys.argv
shadow='--shadow' in sys.argv
halve='--halve' in sys.argv
if halve and not (shadow and split):
    raise ValueError('Use --halve only as a check of --shadow --daily.')
detectors='--events' in sys.argv
if (split or shadow or detectors) and (not annual or not adaptive or deep or len(sys.argv)<5):
    raise ValueError('Shadow controls use --annual --adaptive and one selected case.')
if detectors and not shadow:
    raise ValueError('--events modifies --shadow only.')
if (simple or adaptive or continuous or quick) and not annual:
    raise ValueError('Use --annual to run the annual controls.')
if simple+adaptive+continuous>1 or simple and quick:
    raise ValueError('Select only one of --simple, --adaptive or --continuous. Simple already selects a short horizon.')
requested={arg for arg in sys.argv[1:] if not arg.startswith('--')}
if deep and (not annual or not adaptive or quick or not requested or not requested<={'itrf-adaptive-tight','itrf-adaptive-trim-tight'}):
    raise ValueError('Select --annual --adaptive --deep and one or both tightened cases.')
output=root/'output'/('Annual-controls' if annual else 'Accuracy')
if deep:
    output=output/'deep'
extra=split or shadow
if extra:
    assert len(requested)==1 and requested<={'itrf-adaptive','itrf-adaptive-trim','itrf-adaptive-tight','itrf-adaptive-trim-tight'}
    tag=('shadow' if shadow else 'legacy')+('-daily' if split else '')+('-events' if detectors else '')+('-quick' if quick else '')
    if halve:
        tag+='-half'
    output=root/'output'/'Annual-resolution'/tag
output.mkdir(parents=True,exist_ok=True)
data=cache/('annual-adaptive-quick' if adaptive and quick else 'annual-adaptive' if adaptive else 'annual-simplified' if simple else 'annual-controls' if annual else 'accuracy-diagnosis')
if continuous:
    data=cache/'annual-continuous'
if deep:
    data=cache/('annual-deep-'+'-'.join(sorted(requested)))
if extra:
    data=cache/('annual-'+tag+'-'+next(iter(requested)))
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
sun=CelestialBodyFactory.getSun()
moon=CelestialBodyFactory.getMoon()
weather=CssiSpaceWeatherData(CssiSpaceWeatherData.DEFAULT_SUPPORTED_NAMES)
assert (weather.getDailyFlux(start),weather.getAverageFlux(start),weather.getAp(start)[0])==(150.,150.,4.)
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

from org.orekit.utils import IERSConventions
# When no EOP are provided, test both the archival GTOD convention and
# modern ITRF Earth orientation, in each case with nominal UT1.
controls=['without-drag','without-srp','itrf','itrf-without-srp','itrf-without-drag']
if annual:
    from org.orekit.frames import LOFType
    from org.orekit.attitudes import LofOffset
    from org.orekit.forces.maneuvers import ConstantThrustManeuver
    controls=['itrf','itrf-trim','itrf-without-srp','itrf-without-drag','itrf-25']
    # Probe the force directly on a prescribed path without numerical
    # integration. Find partial eclipses over four seasons, sample their
    # shoulders and the fully illuminated and shadowed arcs.
    base = FramesFactory.getITRF(IERSConventions.IERS_2010,True)
    earth=OneAxisEllipsoid(6378137.,1/298.257223563,base)
    light=SolarRadiationPressure(149597870700.,4.56e-6,sun,earth,IsotropicRadiationSingleCoefficient(.4,1.3))
    probes=[]
    for day in ([] if simple or adaptive or continuous else [0,90,180,270,365]):
        for t in range(6000):
            elapsed=day*86400.+t
            state=SpacecraftState(orbit.shiftedBy(elapsed)).withMass(9.96)
            ratio=light.getLightingRatio(state)
            if t%300 and not 0.<ratio<1.:
                continue
            dt=state.getDate()
            acc=light.acceleration(state,light.getParameters(dt))
            axes=frame.getStaticTransformTo(teme,dt)
            probes.append({'seconds':elapsed,'ratio':ratio,
                'temeM':list(axes.transformPosition(state.getPosition()).toArray()),
                'sunTemeM':list(sun.getPosition(dt,teme).toArray()),
                'srpMps2':list(axes.transformVector(acc).toArray())})
    if probes:
        (output/'orekit-lighting.json').write_text(json.dumps({'sha256':hashes,'probes':probes},indent=2))
        print('Direct SRP samples',len(probes),flush=True)
    if simple:
        controls=['itrf-central','itrf-central-5','itrf-central-without-srp','itrf-full-5','itrf-trim-5']
    if adaptive or continuous:
        import subprocess
        from jpype import addClassPath, JClass
        source=root/'validation'/('ContinuousPressure.java' if continuous else 'LightAwareDP853.java')
        if shadow:
            source=root/'validation'/'ShadowDP853.java'
        hashes[source.name]=sha256(source.read_bytes()).hexdigest()
        jars=cache/'orekit'/'orekit_jpype'/'jars'
        javac=Path(os.environ['JAVA_HOME'])/'bin'/'javac' if os.getenv('JAVA_HOME') else 'javac'
        subprocess.run([str(javac),'-classpath',str(jars/'*'),'-d',str(data),str(source)],check=True)
        addClassPath(str(data))
        if continuous:
            continuous_pressure=JClass('ContinuousPressure')
            controls=['itrf-central-continuous','itrf-continuous']
        else:
            light_solver=JClass('ShadowDP853' if shadow else 'LightAwareDP853')
            controls=['itrf-adaptive','itrf-adaptive-trim','itrf-adaptive-tight','itrf-adaptive-trim-tight','itrf-central-adaptive']
if requested-set(controls):
    raise ValueError('Unknown controls for these options: '+', '.join(sorted(requested-set(controls))))
for scenario in controls:
    if requested and scenario not in requested:
        continue
    base = FramesFactory.getITRF(IERSConventions.IERS_2010,True) if scenario.startswith('itrf') else fixed
    earth=OneAxisEllipsoid(6378137.,1/298.257223563,base)
    max_step=5. if scenario.endswith('-5') else 25. if scenario.endswith('-25') else 75.
    cap=.25 if scenario.endswith('-tight') else 1.
    if shadow:
        cap=.45 if scenario.endswith('-tight') else .9
        if halve:
            cap*=.5
    integrator=light_solver(max_step,atol,rtol,cap) if adaptive else DormandPrince853Integrator(1e-6,max_step,atol,rtol)
    if shadow:
        integrator.useDetectors(detectors)
    solver=NumericalPropagator(integrator)
    solver.setOrbitType(OrbitType.CARTESIAN)
    solver.setInitialState(SpacecraftState(orbit).withMass(9.96))
    light=integrator.radiation(sun,earth) if adaptive else SolarRadiationPressure(149597870700.,4.56e-6,sun,earth,IsotropicRadiationSingleCoefficient(.4,1.3))
    if continuous:
        light=continuous_pressure(sun,earth)
    model=NRLMSISE00(weather,sun,earth,utc).withSwitch(9,1).withLocalSolarTimeMode(NRLMSISE00.LocalSolarTimeMode.MEAN)
    for force in [HolmesFeatherstoneAttractionModel(base,harmonics),ThirdBodyAttraction(sun),ThirdBodyAttraction(moon),
                  SolidTides(base,6378136.3,mu,TideSystem.TIDE_FREE,love,sun,moon),Relativity(mu)]:
        if 'central' not in scenario:
            solver.addForceModel(force)
    if not scenario.endswith('without-drag') and 'central' not in scenario:
        solver.addForceModel(DragForce(model,IsotropicDrag(.15,2.2)))
    if not scenario.endswith('without-srp'):
        solver.addForceModel(light)
    if 'trim' in scenario.split('-'):
        for t,axis,name in [(2490.,Vector3D.PLUS_J,'raise'),(8229.,Vector3D.MINUS_J,'return')]:
            solver.addForceModel(ConstantThrustManeuver(start.shiftedBy(t),30.,.05,225.,LofOffset(frame,LOFType.QSW),axis,name))
    record={'scenario':scenario,'orekit':str(FramesFactory.class_.getProtectionDomain().getCodeSource().getLocation()).split('/')[-1],
            'sha256':hashes,'maxStepS':max_step,'positionToleranceM':1e-8,'rows':[]}
    if extra:
        record.update(dailySplit=split,shadowController=shadow,shadowDetectors=detectors or not shadow)
    previous=0
    t0=time.monotonic()
    for day in ([0,1,3,7] if simple or 'central' in scenario else [0,1,3,7,30] if quick else [0,1,3,7,30,90,180,365] if annual else [0,1,3,7,30,90]):
        if split and day:
            for d in range(previous+1,day+1):
                # NRLMSISE-00 changes day-of-year discontinuously. Use a
                # one millisecond bridge rather than straddling a date.
                solver.propagate(start.shiftedBy(d*86400.-.001))
                state=solver.propagate(start.shiftedBy(d*86400.))
            previous=day
        else:
            state=solver.propagate(start.shiftedBy(day*86400.)) if day else solver.getInitialState()
        pv=dated_pv(state.getPVCoordinates(),state.getDate(),frame,teme)
        record['rows'].append({'day':day,'p':list(pv.getPosition().toArray()),'vel':list(pv.getVelocity().toArray())})
        if annual:
            if adaptive:
                record['penumbraStepS']=cap
                record['rows'][-1]['extraRejections']=integrator.getShortenedCount()
            record['rows'][-1]['massKg']=state.getMass()
            record['rows'][-1]['itrfM']=list(state.getPosition(base).toArray())
            (output/('orekit-'+scenario+'.json')).write_text(json.dumps(record,indent=2))
        print(scenario,day,round(time.monotonic()-t0,2),flush=True)
    (output/('orekit-'+scenario+'.json')).write_text(json.dumps(record,indent=2))
