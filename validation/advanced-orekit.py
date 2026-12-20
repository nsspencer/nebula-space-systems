"""Rebuild the numerical reference from external data and orbital elements only."""
from datetime import datetime
from hashlib import sha256
from math import radians
from pathlib import Path
import json
import sys
import zipfile

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / '.orbital-cache'
sys.path.insert(0, str(CACHE / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from jpype import JArray, JDouble, JProxy
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.orekit.bodies import OneAxisEllipsoid, CelestialBodyFactory, GeodeticPoint
from org.orekit.frames import FramesFactory
from org.orekit.utils import IERSConventions, Constants
from org.orekit.orbits import OrbitType, KeplerianOrbit, PositionAngleType
from org.orekit.propagation.numerical import NumericalPropagator
from org.orekit.propagation import SpacecraftState
from org.orekit.forces.gravity import HolmesFeatherstoneAttractionModel, ThirdBodyAttraction
from org.orekit.forces.gravity.potential import GravityFieldFactory, TideSystem
from org.orekit.forces.drag import DragForce, IsotropicDrag
from org.orekit.forces.radiation import SolarRadiationPressure, IsotropicRadiationSingleCoefficient
from org.orekit.models.earth.atmosphere.data import CssiSpaceWeatherData
from org.orekit.models.earth.atmosphere import NRLMSISE00, Atmosphere
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator

DATA = CACHE / 'orekit-data.zip'
SETTINGS = HERE / 'advanced-cases.json'
FIELD = HERE / 'inputs' / 'egm96-12.txt'
CONFIG = json.loads(SETTINGS.read_text())
setup_orekit_data(str(DATA), False)
UTC = TimeScalesFactory.getUTC()
START = AbsoluteDate(CONFIG['epoch'], UTC)
TEME = FramesFactory.getTEME()
GMST = FramesFactory.getGTOD(False)
ITRF = FramesFactory.getITRF(IERSConventions.IERS_2010, True)
EOP = FramesFactory.getEOPHistory(IERSConventions.IERS_2010, True)
EQUINOX = FramesFactory.getEOPHistory(IERSConventions.IERS_1996, True)
SW = CssiSpaceWeatherData(CssiSpaceWeatherData.DEFAULT_SUPPORTED_NAMES)
SUN, MOON = CelestialBodyFactory.getSun(), CelestialBodyFactory.getMoon()
MU = 398600441800000.0
BUS = CONFIG['spacecraft']


def field(n):
    c, s = ([[0.] * (j+1) for j in range(n+1)] for _ in range(2))
    c[0][0] = 1.
    seen = set()
    for line in FIELD.read_text().splitlines():
        if not line.strip() or line.startswith('#'):
            continue
        i, j, x, y = line.split()
        i, j = int(i), int(j)
        if i <= n:
            c[i][j], s[i][j] = float(x), float(y)
            seen.add((i, j))
    assert len(seen) == (n+1)*(n+2)//2-3
    matrix = JArray(JDouble, 2)
    return GravityFieldFactory.getNormalizedProvider(
        6378136.3, MU, TideSystem.TIDE_FREE, matrix(c), matrix(s))


def environment():
    weather, eop = [], []
    t0 = round(datetime.fromisoformat(CONFIG['epoch'].replace('Z', '+00:00')).timestamp()*1000)
    for day in range(max(case['hours'] for case in CONFIG['runs'])//24+2):
        date = START.shiftedBy(day*86400.)
        pole = EOP.getPoleCorrection(date)
        stamp = t0 + day*86400000
        nutation = EQUINOX.getEquinoxNutationCorrection(date)
        eop.append([stamp, EOP.getUT1MinusUTC(date), pole.getXp()/Constants.ARC_SECONDS_TO_RADIANS,
                    pole.getYp()/Constants.ARC_SECONDS_TO_RADIANS, 'OBS',
                    *[v/Constants.ARC_SECONDS_TO_RADIANS for v in nutation]])
        weather.append([stamp, SW.getDailyFlux(date), SW.getAverageFlux(date), SW.getAp(date)[0], 'OBS'])
    assert eop[0][1] != 0 and weather[0][1] > 0
    return dict(weather=weather, eop=eop)


def vector(pv):
    return list(pv.getPosition().toArray()) + list(pv.getVelocity().toArray())


def bounded_atmosphere(model, earth):
    """Optional sensitivity run only. Standard Orekit runs use its native atmosphere."""
    def density(date, position, frame):
        if position.getNorm() > 7428137.:
            return 0.
        p = earth.transform(position, frame, date)
        if p.getAltitude() <= 1.e6:
            return model.getDensity(date, position, frame)
        if p.getAltitude() >= 1.05e6:
            return 0.
        top = earth.transform(GeodeticPoint(p.getLatitude(), p.getLongitude(), 1.e6))
        x = (p.getAltitude()-1.e6)/50000.
        return model.getDensity(date, top, earth.getBodyFrame()) * (1.-3.*x**2 + 2.*x**3)
    return JProxy(Atmosphere, dict={'getDensity': density, 'getFrame': model.getFrame,
                                    'getVelocity': model.getVelocity})


def propagate(case, max_step):
    switches = case['forces']
    o = CONFIG['orbits'][case['orbit']]
    orbit = KeplerianOrbit(o['semiMajorAxisKm']*1000., float(o['eccentricity']), radians(o['inclination']),
                           radians(o['argument']), radians(o['raan']), radians(o['anomaly']),
                           PositionAngleType.MEAN, TEME, START, MU)
    atol, rtol = NumericalPropagator.tolerances(1.e-8, orbit, OrbitType.CARTESIAN)
    solver = NumericalPropagator(DormandPrince853Integrator(1.e-6, max_step, atol, rtol))
    solver.setOrbitType(OrbitType.CARTESIAN)
    solver.setInitialState(SpacecraftState(orbit).withMass(float(BUS['massKg'])))
    fixed = ITRF if 'eop' in switches else GMST
    earth = OneAxisEllipsoid(6378137., 1./298.257223563, fixed)
    if case['gravity']:
        solver.addForceModel(HolmesFeatherstoneAttractionModel(fixed, field(case['gravity'])))
    for key, body in [('sun', SUN), ('moon', MOON)]:
        if key in switches:
            solver.addForceModel(ThirdBodyAttraction(body))
    if 'srp' in switches:
        surface = IsotropicRadiationSingleCoefficient(float(BUS['srpAreaM2']), float(BUS['cr']))
        solver.addForceModel(SolarRadiationPressure(149597870700., 4.56e-6, SUN, earth, surface))
    if 'drag' in switches:
        atmosphere = NRLMSISE00(SW, SUN, earth, UTC).withSwitch(9, 1).withLocalSolarTimeMode(
            NRLMSISE00.LocalSolarTimeMode.MEAN)
        if case.get('extrapolateDrag') is False:
            atmosphere = bounded_atmosphere(atmosphere, earth)
        solver.addForceModel(DragForce(atmosphere, IsotropicDrag(float(BUS['dragAreaM2']), float(BUS['cd']))))
    seconds = case['hours']*3600
    generator = solver.getEphemerisGenerator()
    solver.propagate(START.shiftedBy(float(seconds)))
    ephemeris = generator.getGeneratedEphemeris()
    samples = []
    for t in range(0, seconds+1, CONFIG['sampleSeconds']):
        date = START.shiftedBy(float(t))
        pv = ephemeris.getPVCoordinates(date, TEME)
        row = [t, *vector(pv)]
        if 'eop' in switches:
            row.extend(vector(ephemeris.getPVCoordinates(date, ITRF)))
        samples.append(row)
    return samples


def campaign(max_step):
    jar = str(FramesFactory.class_.getProtectionDomain().getCodeSource().getLocation())
    meta = {'orekit': jar.split('/')[-1],
            'maxStepSeconds': max_step, 'sha256': {}}
    for file in [SETTINGS, FIELD]:
        meta['sha256'][file.name] = sha256(file.read_bytes().replace(b'\r\n',b'\n')).hexdigest()
    with zipfile.ZipFile(DATA) as archive:
        for base in ['tai-utc.dat', 'lnxp1990.440', 'finals.all', 'finals2000A.all', 'SpaceWeather-All-v1.2.txt']:
            src, = [s for s in archive.namelist() if s.endswith('/' + base)]
            meta['sha256'][base] = sha256(archive.read(src)).hexdigest()
    runs = {}
    for case in CONFIG['runs']:
        print(case['id'], flush=True)
        runs[case['id']] = propagate(case, max_step)
    return dict(meta=meta, environment=environment(), runs=runs)


if __name__ == '__main__':
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE/'advanced-reference.json'
    result = campaign(float(sys.argv[2]) if len(sys.argv) > 2 else 8.)
    output.write_text(json.dumps(result, allow_nan=False, separators=(',', ':')) + '\n')
