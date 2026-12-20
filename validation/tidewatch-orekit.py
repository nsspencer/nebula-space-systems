"""Independent two-impulse Tidewatch reference. No Studio trajectory or events are read."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from math import radians, sqrt, exp
from pathlib import Path
import json
import re
import runpy
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CACHE = ROOT / '.orbital-cache'
# Reuse JVM, data loaders and pinned constants, not the historical TEME solver.
api = runpy.run_path(str(HERE/'advanced-orekit.py'))
globals().update({k:v for k,v in api.items() if k[0].isupper() or k == 'vector'})
from org.hipparchus.geometry.euclidean.threed import Vector3D
from org.orekit.orbits import CartesianOrbit
from org.orekit.utils import PVCoordinates, LoveNumbers
from org.orekit.forces.gravity import Relativity, SolidTides
from org.orekit.propagation.events import ApsideDetector
from org.orekit.propagation.events.handlers import StopOnDecreasing
from scipy.optimize import brentq

START = AbsoluteDate('2026-12-15T00:00:00', UTC)
T0 = round(datetime(2026,12,15,tzinfo=timezone.utc).timestamp()*1000)
GCRF = FramesFactory.getGCRF()
R = 6378137.
RE = 6378136.3
GOAL = R + 530000.
WET, DRY, EXHAUST = 145., 127., 230.*9.80665
DURATION = 172800.
COF = CACHE/'gmat-egm96.cof'
EARTH = OneAxisEllipsoid(R, 1./298.257223563, ITRF)
ATM = NRLMSISE00(SW, SUN, EARTH, UTC).withSwitch(9, 1).withLocalSolarTimeMode(
    NRLMSISE00.LocalSolarTimeMode.MEAN)


def environment():
    # Pin the same inputs, including a margin for EOP interpolation.
    eop, weather = [], []
    for day in range(-2, 6):
        date, stamp = START.shiftedBy(day*86400.), T0+day*86400000
        pole = EOP.getPoleCorrection(date)
        sec = Constants.ARC_SECONDS_TO_RADIANS
        corr = [*EQUINOX.getEquinoxNutationCorrection(date),*EOP.getNonRotatinOriginNutationCorrection(date)]
        eop.append([stamp, EOP.getUT1MinusUTC(date),pole.getXp()/sec,pole.getYp()/sec,'PRD',
                    *[v/sec for v in corr]])
        weather.append([stamp,SW.getDailyFlux(date),SW.getAverageFlux(date),SW.getAp(date)[0],'PRD'])
    return dict(eop=eop,weather=weather)


def field():
    digest = sha256(COF.read_bytes()).hexdigest()
    assert digest == '4735c9301e20ee8db09b6d0882a24671b327cd35ec5740ea497c8eeb43a39807'
    n = 48
    c,s = ([[0.]*(i+1) for i in range(n+1)] for _ in range(2))
    seen = set()
    c[0][0] = 1.
    for line in COF.read_text().splitlines():
        if line.startswith('RECOEF'):
            i,j = map(int,line[6:14].split())
            if i>n:
                break
            vals = [float(x) for x in re.findall(r'[+-]?\d\.\d+E[+-]\d+',line[14:])]
            c[i][j],s[i][j] = (vals+[0.])[:2]
            seen.add((i,j))
    assert len(seen)==1222
    matrix=JArray(JDouble,2)
    return GravityFieldFactory.getNormalizedProvider(RE,MU,TideSystem.TIDE_FREE,matrix(c),matrix(s))


def tides(mode):
    if mode=='iers':
        return SolidTides(ITRF, RE, MU, TideSystem.TIDE_FREE, IERSConventions.IERS_2010,
                          TimeScalesFactory.getUT1(IERSConventions.IERS_2010,True),SUN,MOON)
    # Orekit evaluates a spherical harmonic expansion with zero lag and the
    # same degree-two elastic response as the browser's closed-form gradient.
    matrix = JArray(JDouble,2)
    def coeff(k):
        return matrix([[k if n==2 else 0. for _ in range(n+1)] for n in range(5)])
    love = LoveNumbers(coeff(.30),coeff(0.),coeff(0.))
    return SolidTides(ITRF,RE,MU,TideSystem.TIDE_FREE,love,SUN,MOON)


def engine(pv, date, mass, cfg):
    orbit = CartesianOrbit(pv,GCRF,date,MU)
    atol,rtol = NumericalPropagator.tolerances(1.e-8,orbit,OrbitType.CARTESIAN)
    solver = NumericalPropagator(DormandPrince853Integrator(1.e-6,cfg.max_step,atol,rtol))
    solver.setOrbitType(OrbitType.CARTESIAN)
    solver.setInitialState(SpacecraftState(orbit).withMass(mass))
    solver.addForceModel(HolmesFeatherstoneAttractionModel(ITRF,GRAVITY))
    if cfg.tides != 'off':
        solver.addForceModel(tides(cfg.tides))
    for body in (SUN,MOON):
        solver.addForceModel(ThirdBodyAttraction(body))
    solver.addForceModel(Relativity(MU))
    solver.addForceModel(SolarRadiationPressure(149597870700.,4.56e-6,SUN,EARTH,
                                               IsotropicRadiationSingleCoefficient(1.,1.3)))
    solver.addForceModel(DragForce(ATM,IsotropicDrag(1.,2.2)))
    return solver


def transverse(pv):
    return pv.getMomentum().crossProduct(pv.getPosition()).normalize()


def arc(cfg, *, raan=285., anomaly=270., bracket=(5., 15.)):
    # Initial elements define a TEME PV at the epoch, then integrate in GCRF.
    orbit=KeplerianOrbit(R+475000.,0.,radians(97.55),0.,radians(raan),radians(anomaly),
                          PositionAngleType.MEAN,TEME,START,MU)
    initial=orbit.getPVCoordinates(GCRF)
    unit=transverse(initial)
    def shoot(burn,save=False):
        vel=initial.getVelocity().add(unit.scalarMultiply(burn))
        after=PVCoordinates(initial.getPosition(),vel)
        mass=WET*exp(-abs(burn)/EXHAUST)
        prop=engine(after,START,mass,cfg)
        prop.addEventDetector(ApsideDetector(prop.getInitialState().getOrbit()).withHandler(StopOnDecreasing()))
        if save:
            gen=prop.getEphemerisGenerator()
        stop=prop.propagate(START.shiftedBy(4200.))
        assert 1600.<stop.getDate().durationFrom(START)<4200.
        if save:
            return after,mass,gen.getGeneratedEphemeris(),stop
        return stop.getPosition().getNorm()-GOAL
    # Bracket independently of the Studio impulse. No shared shooting guesses.
    burn=brentq(shoot,*bracket,xtol=1.e-10)
    after,mass,first,stop=shoot(burn,True)
    t1=stop.getDate().durationFrom(START)
    coast=stop.getPVCoordinates()
    r=coast.getPosition()
    v=transverse(coast).scalarMultiply(sqrt(MU/r.getNorm()))
    circ=PVCoordinates(r,v)
    dv2=v.subtract(coast.getVelocity()).getNorm()
    final_mass=mass*exp(-dv2/EXHAUST)
    prop=engine(circ,stop.getDate(),final_mass,cfg)
    gen=prop.getEphemerisGenerator()
    prop.propagate(START.shiftedBy(DURATION))
    last=gen.getGeneratedEphemeris()
    def pv(t):
        return (first if t<t1 else last).getPVCoordinates(START.shiftedBy(float(t)),GCRF)
    def row(t,dv,m,state):
        return dict(t=t,dv=dv,mass=m,fuel=m-DRY,pv=vector(state))
    burns=[row(0.,burn,mass,after),row(t1,0.,mass,coast),row(t1,dv2,final_mass,circ)]
    print('segments',[(b['t'],b['dv'],b['fuel']) for b in burns],flush=True)
    samples=[]
    for t in range(0,int(DURATION)+1,300):
        state=pv(t)
        fixed=GCRF.getTransformTo(ITRF,START.shiftedBy(float(t))).transformPVCoordinates(state)
        samples.append([t,*vector(state),*vector(fixed)])
    return pv,dict(burns=burns,states=samples)


def provenance(cfg):
    sha={COF.name:sha256(COF.read_bytes()).hexdigest()}
    with zipfile.ZipFile(DATA) as z:
        for base in ['tai-utc.dat','lnxp1990.440','finals.all','finals2000A.all','SpaceWeather-All-v1.2.txt']:
            path,=[p for p in z.namelist() if p.endswith('/'+base)]
            sha[base]=sha256(z.read(path)).hexdigest()
    jar=str(FramesFactory.class_.getProtectionDomain().getCodeSource().getLocation())
    return dict(orekit=jar.split('/')[-1],sha256=sha,tides=cfg.tides,maxStepSeconds=cfg.max_step)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--tides',choices=['elastic','iers','off'],default='elastic')
    parser.add_argument('--max-step',type=float,default=8.)
    parser.add_argument('--search-step',type=float,choices=[1.,.5,.25],default=1.)
    parser.add_argument('--dynamics-only',action='store_true')
    parser.add_argument('--out',type=Path,default=HERE/'tidewatch-reference.json')
    args=parser.parse_args()
    inputs=environment()
    (CACHE/'tidewatch-env.json').write_text(json.dumps(inputs))
    GRAVITY=field()
    pv,results=arc(args)
    results.update(meta=provenance(args),environment=inputs)
    if not args.dynamics_only:
        from tidewatch_geometry import geometry
        results.update(geometry(pv,START,ITRF,SUN,search_step=args.search_step))
    args.out.write_text(json.dumps(results,allow_nan=False,separators=(',',':'))+'\n')
    print(args.out,flush=True)
