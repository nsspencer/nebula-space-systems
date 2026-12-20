"""Independent Sable orbit and one-way light-time reference (no Studio states).

build(project)(t) gives TEME position and velocity (km, km/s), and terrestrial
to TEME rotation and its kinematic rate (/s). t is UTC seconds from project
start. All leading array dimensions are preserved. Only the calibration pass
in Sable is supported. Run this file to test interpolation against Orekit.
"""
from datetime import datetime, timezone
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import sys
import zipfile

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.optimize import brentq

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache'
if (CACHE / 'orekit').is_dir():
    sys.path.insert(0, str(CACHE / 'orekit'))
import orekit_jpype

# Existing validation installations on Windows sometimes expose only the Java shim.
if sys.platform == 'win32' and not os.environ.get('JAVA_HOME'):
    jdk_root = Path(os.environ.get('ProgramFiles', 'C:/Program Files')) / 'Java'
    jvm = next(iter(sorted(jdk_root.glob('jdk-*/bin/server/jvm.dll'), reverse=True)), None)
    if jvm:
        os.environ['JAVA_HOME'] = str(jvm.parents[2])
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator
from org.orekit.bodies import GeodeticPoint, OneAxisEllipsoid
from org.orekit.estimation.measurements import AbstractMeasurement
from org.orekit.forces.gravity import J2OnlyPerturbation
from org.orekit.frames import FramesFactory, TopocentricFrame
from org.orekit.orbits import KeplerianOrbit, OrbitType, PositionAngleType
from org.orekit.propagation import SpacecraftState
from org.orekit.propagation.numerical import NumericalPropagator
from org.orekit.time import AbsoluteDate, TimeScalesFactory
from org.orekit.utils import Constants, IERSConventions

DATA = CACHE / 'orekit-eop'
FILES = ('tai-utc.dat', 'finals.all', 'finals2000A.all')
if all((DATA / name).is_file() for name in FILES):
    HASHES = {n: sha256((DATA / n).read_bytes()).hexdigest() for n in FILES}
else:
    DATA = CACHE / 'orekit-data.zip'
    with zipfile.ZipFile(DATA) as arc:
        HASHES = {n: sha256(arc.read(next(s for s in arc.namelist()
                                        if s.endswith('/'+n)))).hexdigest() for n in FILES}
setup_orekit_data(str(DATA), False)
UTC = TimeScalesFactory.getUTC()
TEME = FramesFactory.getTEME()
R = Constants.WGS84_EARTH_EQUATORIAL_RADIUS
F = Constants.WGS84_EARTH_FLATTENING
MU, J2 = 3.986004418e14, 1.08262999e-3
OREKIT_VERSION = Path(str(AbsoluteDate.class_.getProtectionDomain().getCodeSource()
                          .getLocation().getPath())).stem.removeprefix('orekit-')


def _propagate(record, start, duration):
    # Ignore serialized mean motion, state vectors, charts and calculated events.
    spec = record[16]
    if (spec['frame'], spec['propagator'], spec['timeScale']) != ('TEME', 'j2', 'UTC'):
        raise ValueError('Expected TEME osculating elements and numerical J2.')
    d = spec['definition']
    rp, ra = [R + 1000*d[k] for k in ('perigeeKm', 'apogeeKm')]
    angles = [math.radians(d[k]) for k in ('inclination', 'argument', 'raan', 'anomaly')]
    kind = {'mean': PositionAngleType.MEAN, 'true': PositionAngleType.TRUE}[d['anomalyType']]
    orbit = KeplerianOrbit((ra+rp)/2, (ra-rp)/(ra+rp), *angles, kind, TEME, start, MU)
    atol, rtol = NumericalPropagator.tolerances(1.e-7, orbit, OrbitType.CARTESIAN)
    solver = NumericalPropagator(DormandPrince853Integrator(1.e-5, 10., atol, rtol))
    solver.setOrbitType(OrbitType.CARTESIAN)
    solver.setInitialState(SpacecraftState(orbit))
    solver.addForceModel(J2OnlyPerturbation(MU, R, J2, TEME))
    gen = solver.getEphemerisGenerator()
    solver.propagate(start.shiftedBy(float(duration)))
    return gen.getGeneratedEphemeris()


def _pv(ephemeris, date):
    pv = ephemeris.getPVCoordinates(date, TEME)
    return np.array([pv.getPosition().toArray(), pv.getVelocity().toArray()])/1000.


def _orientation(frame, date):
    tf = frame.getTransformTo(TEME, date)
    rot = np.array(tf.getRotation().getMatrix())
    # Transform angular rates are expressed in destination axes. Orekit's
    # kinematic rate includes the Earth's spin used in station velocities.
    return np.array([rot, np.cross(rot.T, np.array(tf.getRotationRate().toArray())).T])


class Orbit:
    def __init__(self, project, itrf=False):
        record, = project['records']
        if record[2] != project['start']:
            raise ValueError('Expected orbit epoch to equal start.')
        iso = datetime.fromtimestamp(project['start']/1000, timezone.utc).isoformat().split('+')[0]
        self.start = AbsoluteDate(iso, UTC)
        self.duration = (project['end']-project['start'])/1000.
        self.ephemeris = _propagate(record, self.start, self.duration+2.)
        # The nominal project uses GMST with UT1=UTC. The IERS alternative
        # changes only the terrestrial orientation, isolating its effect.
        self.frame = (FramesFactory.getITRF(IERSConventions.IERS_2010, True) if itrf
                      else FramesFactory.getGTOD(False))
        self.earth = OneAxisEllipsoid(R, F, self.frame)
        self.metadata = dict(
            tool='Orekit '+OREKIT_VERSION,
            solver='Cartesian Dormand-Prince 8(5,3), max step 10 s, J2OnlyPerturbation',
            muM3s2=MU, j2=J2, earthRadiusM=R, frame=str(self.frame), epoch=iso+'Z',
            dataSHA256=HASHES)
        if itrf:
            eop = FramesFactory.getEOPHistory(IERSConventions.IERS_2010, True)
            if self.start.isBefore(eop.getStartDate()) or self.start.shiftedBy(self.duration).isAfter(eop.getEndDate()):
                raise ValueError('Missing EOP for scenario dates.')
            poles = eop.getPoleCorrection(self.start)
            self.metadata.update(ut1MinusUtcS=eop.getUT1MinusUTC(self.start),
                                 xpRad=poles.getXp(), ypRad=poles.getYp())
        # Provide two seconds of padding on each side for light time.
        ts = np.arange(-2, math.floor(self.duration)+3)
        earlier = _propagate(record, self.start, -2.)
        self._state = CubicSpline(ts, [_pv(earlier if t<0 else self.ephemeris,
                                          self.start.shiftedBy(float(t))) for t in ts],
                                   extrapolate=False)
        self._rot = CubicSpline(ts, [_orientation(self.frame, self.start.shiftedBy(float(t))) for t in ts],
                                 extrapolate=False)
        self.metadata['interpolation'] = self._check(project['targets'])
        self.doppler = {}
        self.metadata['observables'] = {
            site['label']: self._observables(site, project['lab']['nodes'])
            for site in project['targets']}

    def map(self, t):
        matrices = self._rot(t)
        return matrices[..., 0, :, :], matrices[..., 1, :, :]

    def __call__(self, t):
        state = self._state(t)
        return state[..., 0, :], state[..., 1, :], *self.map(t)

    def direct(self, t, site):
        """Uninterpolated Java receiver PV, station PV, light time and local angles."""
        point = GeodeticPoint(math.radians(site['latitude']), math.radians(site['longitude']),
                              site['heightKm']*1000.)
        topo = TopocentricFrame(self.earth, point, site['label'])
        rx = self.start.shiftedBy(float(t))
        pv = self.ephemeris.getPVCoordinates(rx, TEME)
        delay = AbstractMeasurement.signalTimeOfFlightAdjustableEmitter(
            topo, rx, pv.getPosition(), rx, TEME)
        tx = rx.shiftedBy(-delay)
        station = topo.getPVCoordinates(tx, TEME)
        ray = pv.getPosition().subtract(station.getPosition())
        speed = pv.getVelocity().subtract(station.getVelocity()).dotProduct(ray.normalize())
        # Differentiate t_tx = t_rx - range/c. Evaluation at retarded epochs
        # alone omits this denominator in a first-order Doppler convention.
        source = station.getVelocity().dotProduct(ray.normalize())
        derivative = speed/(1.-source/Constants.SPEED_OF_LIGHT)
        angles = topo.getTrackingCoordinates(pv.getPosition(), TEME, tx)
        return dict(rangeKm=angles.getRange()/1000., delayS=delay, radialKmS=speed/1000.,
                    retardedKmS=derivative/1000.,
                    elevation=math.degrees(angles.getElevation()), txAz=math.degrees(angles.getAzimuth()))

    def _observables(self, site, nodes):
        """Direct one-way observables under the authored single-pass assumptions."""
        node, = [n for n in nodes if n['op']=='downlinkRate' and
                 n['refs']['satellite']=='point:'+site['id']]
        link = {**node['downlink'], **node['params']}
        ts = range(int(self.duration)+1)
        rows = [self.direct(t, site) for t in ts]

        def events(mask):
            def crossing(t):
                return self.direct(t, site)['elevation']-mask
            above = [q['elevation'] >= mask for q in rows]
            edges = [brentq(crossing, i-1., float(i), xtol=1.e-9)
                     for i in ts if i and above[i] != above[i-1]]
            if len(edges) != 2 or above[0] or above[-1]:
                raise ValueError('Expected one complete pass over each Sable site.')
            return edges

        visible = [i for i in ts if rows[i]['elevation']>=0.]
        hz = link['frequencyMHz']*1.e9/Constants.SPEED_OF_LIGHT  # per km/s
        self.doppler[site['label']] = np.array([-q['retardedKmS']*hz for q in rows])
        correction = [abs(rows[i]['retardedKmS']-rows[i]['radialKmS'])*hz
                      for i in visible]
        # Independently check the analytic derivative with a fourth-order
        # centered difference of Orekit delay. The optional ITRF frame can
        # include small Earth orientation variations beyond the spin term.
        residual = []
        h = .125
        for i in visible[::15]:
            a,b,c,d = [self.direct(i+h*j, site)['delayS'] for j in (-2,-1,1,2)]
            rate = (a-8*b+8*c-d)/(12*h)*Constants.SPEED_OF_LIGHT/1000.
            residual.append(abs(rate-rows[i]['retardedKmS'])*hz)
        return dict(horizonSeconds=events(0.), maskSeconds=events(link['minElevation']),
                    visibleSamples=len(visible), peakRetardedCorrectionHz=max(correction),
                    derivativeChecks=len(residual), peakDerivativeCheckHz=max(residual))

    def _check(self, sites):
        # Compare a separate vectorized one-way solution against the native
        # Orekit APIs on held-out fractional epochs for every emitter.
        ts = np.linspace(.257, self.duration-.145, 31)
        r, v, _, _ = self(ts)
        truth = np.array([_pv(self.ephemeris, self.start.shiftedBy(float(t))) for t in ts])
        errors = dict(positionM=float(np.max(np.linalg.norm(r-truth[:,0], axis=-1))*1000),
                      speedMS=float(np.max(np.linalg.norm(v-truth[:,1], axis=-1))*1000))
        for site in sites:
            lat, lon = np.radians([site['latitude'], site['longitude']])
            xyz = np.array(self.earth.transform(GeodeticPoint(float(lat), float(lon),
                                                            site['heightKm']*1000.)).toArray())/1000.
            up = np.array([np.cos(lat)*np.cos(lon), np.cos(lat)*np.sin(lon), np.sin(lat)])
            delay = 0.
            for _ in range(5):
                rot, rate = self.map(ts-delay)
                ray = r-rot@xyz
                ranges = np.linalg.norm(ray, axis=-1)
                delay = ranges/299792.458
            radial = np.sum(ray*(v-rate@xyz), axis=-1)/ranges
            elevation = np.degrees(np.arcsin(np.sum(ray*(rot@up), axis=-1)/ranges))
            refs = [self.direct(t, site) for t in ts]
            for key, values in [('delayS', delay), ('radialKmS', radial),
                                ('rangeKm', ranges), ('elevation', elevation)]:
                err = float(np.max(np.abs(values-[q[key] for q in refs])))
                errors[key] = max(errors.get(key, 0.), err)
        limits = dict(positionM=.0001, speedMS=1.e-6, delayS=1.e-12,
                      rangeKm=1.e-7, radialKmS=1.e-9, elevation=1.e-8)
        if not all(errors[k] < v for k,v in limits.items()):
            raise ValueError(f'Off-knot Orekit cross-check failed: {errors}')
        return dict(stepSeconds=1, heldOutEpochs=len(ts), stationChecks=len(ts)*len(sites),
                    maxAbsoluteError=errors)


def build(project, itrf=False):
    return Orbit(project, itrf)


if __name__ == '__main__':
    p = json.loads((ROOT/'output/Sable/Sable-study.json').read_text(encoding='utf-8'))['project']
    for flag in (False, True):
        case = build(p, itrf=flag)
        print(json.dumps(case.metadata, indent=2))
        print(case.direct(600., p['targets'][0]))
