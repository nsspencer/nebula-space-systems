"""Independent validation of Meridian's two 24 h sampled coverage definitions.

Run from the project root with the Python/JDK dependencies in validation/README.md:
    python validation/meridian-orekit.py
The authored scenario JSON supplies only inputs. No Studio output or orbit states
are read. See validation/meridian-reference.json for columns and units.
"""
from datetime import datetime, timezone
from hashlib import sha256
from math import ceil, radians
from pathlib import Path
import json
import sys
import zipfile

import numpy as np
from scipy.optimize import brentq, minimize_scalar
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CACHE = ROOT / '.orbital-cache'
if (CACHE / 'orekit').is_dir():
    sys.path.insert(0, str(CACHE / 'orekit'))
import orekit_jpype

orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.time import AbsoluteDate, TimeScalesFactory
from org.orekit.frames import FramesFactory, TopocentricFrame
from org.orekit.bodies import GeodeticPoint, OneAxisEllipsoid
from org.orekit.orbits import KeplerianOrbit, OrbitType, PositionAngleType
from org.orekit.propagation import SpacecraftState
from org.orekit.propagation.numerical import NumericalPropagator
from org.orekit.forces.gravity import J2OnlyPerturbation
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator

# Match the designed J2 model. No Earth orientation corrections were requested.
# Load only leap seconds, keeping polar motion and UT1-UTC corrections disabled.
DATA = CACHE / 'meridian'
DATA.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(CACHE / 'orekit-data.zip') as z:
    name, = [s for s in z.namelist() if s.endswith('/tai-utc.dat')]
    leap = z.read(name)
    (DATA / 'tai-utc.dat').write_bytes(leap)
setup_orekit_data(str(DATA), False)
UTC = TimeScalesFactory.getUTC()
TEME = FramesFactory.getTEME()
FIXED = FramesFactory.getGTOD(False)
R, F, MU, J2 = 6378137., 1./298.257223563, 3.986004418e14, 1.08262999e-3
EARTH = OneAxisEllipsoid(R, F, FIXED)
SPAN = 86400
STEP = 60
MASK = radians(10)
COLUMNS = ['coveragePct', 'longestGapS', 'meanRevisitS', 'p95RevisitS',
           'passes', 'maxSimultaneous', 'firstAccessS']
PROBES = [(-89.5, -179.5), (-69.5, 61.5), (-66.5, 10.5), (-55.5, 165.5),
          (-52.5, -179.5), (-45.5, 179.5), (-41.5, -72.5), (-30.5, 15.5),
          (-20.5, -125.5), (-5.5, 54.5), (0.5, 0.5), (0.5, -179.5),
          (5.5, 179.5), (10.5, -40.5), (23.5, 85.5), (38.5, -77.5),
          (42.5, 123.5), (48.5, -2.5), (53.5, 1.5), (57.5, -178.5),
          (65.5, -10.5), (67.5, 125.5), (69.5, -140.5), (89.5, 179.5)]


def read_inputs():
    studies = []
    for i, name in enumerate(['one-or-more', 'two-or-more'], 1):
        data = HERE / 'inputs' / 'Meridian' / (name + '.json')
        project = json.loads(data.read_text(encoding='utf8'))['project']
        definition, = project['coverageDefinitions']
        settings = definition['settings']
        assert settings['grid'] == {'spacing': 1, 'mode': 'sampled'}
        assert settings['stepSeconds'] == STEP and settings['requiredCount'] == i
        assert settings['mask'] == 10 and settings['halfCone'] == 90
        assert settings['daylight'] == settings['lighting'] == 'any'
        assert definition['assetIds'] is None and definition['window'] is None
        assert len(project['records']) == 12 and project['end'] - project['start'] == SPAN*1000
        studies.append((project['start'], project['records']))
    assert studies[0] == studies[1]
    start, records = studies[0]
    assert all(start == r[2] == r[16]['start'] for r in records)
    iso = datetime.fromtimestamp(start/1000, timezone.utc).isoformat().split('+')[0]
    return AbsoluteDate(iso, UTC), records


def integrate(record, epoch):
    spec = record[16]
    d = spec['definition']
    assert spec['propagator'] == 'j2' and spec['frame'] == 'TEME'
    assert d['anomalyType'] == 'mean'
    rp, ra = [R + 1000*d[k] for k in ('perigeeKm','apogeeKm')]
    angles = [radians(d[k]) for k in ('inclination', 'argument', 'raan', 'anomaly')]
    orbit = KeplerianOrbit((ra+rp)/2, (ra-rp)/(ra+rp), *angles,
                           PositionAngleType.MEAN, TEME, epoch, MU)
    atol, rtol = NumericalPropagator.tolerances(1.e-6, orbit, OrbitType.CARTESIAN)
    solver = NumericalPropagator(DormandPrince853Integrator(1.e-4, 20., atol, rtol))
    solver.setOrbitType(OrbitType.CARTESIAN)
    solver.setInitialState(SpacecraftState(orbit))
    solver.addForceModel(J2OnlyPerturbation(MU, R, J2, TEME))
    generator = solver.getEphemerisGenerator()
    solver.propagate(epoch.shiftedBy(float(SPAN)))
    return generator.getGeneratedEphemeris()


def sites(latitude, longitude):
    """WGS84 surface position and ellipsoidal up, in the Orekit fixed frame."""
    lat, lon = np.radians(latitude), np.radians(longitude)
    up = np.array([np.cos(lat)*np.cos(lon), np.cos(lat)*np.sin(lon), np.sin(lat)]).T
    position = up * (R / np.sqrt(1 - F*(2-F)*up[:, 2]**2))[:, None]
    position[:, 2] *= (1-F)**2
    return position, up


def counts_grid(fleet):
    lat, lon = np.mgrid[-89.5:90:1, -179.5:180:1].reshape(2, -1)
    xyz, normal = sites(lat, lon)
    tree = cKDTree(xyz)
    vote = np.zeros((len(lat), SPAN//STEP), dtype=np.uint8)
    # At 10 degrees elevation, every valid ray also has a positive radial
    # component (the geodetic/geocentric latitude difference is <0.2 deg).
    # The chord tangent to the polar sphere therefore bounds all slant ranges.
    rmin = R * (1-F)
    for satellite in fleet:
        sample = satellite[STEP//2//5::STEP//5]
        rmax = np.linalg.norm(sample, axis=1).max()
        radius = np.sqrt(rmax*rmax-rmin*rmin) + 1.
        near = tree.sparse_distance_matrix(cKDTree(sample), radius, output_type='coo_matrix')
        row, t = near.row, near.col
        enu_z = np.einsum('ij,ij->i', sample[t]-xyz[row], normal[row])
        seen = enu_z >= near.data*np.sin(MASK)
        vote[row[seen], t[seen]] += 1
    return lat, lon, vote


def metrics(windows, peak):
    if not windows:
        return [0., SPAN, None, None, 0, peak, None]
    covered = sum(b-a for a,b in windows)
    gaps = sorted(right[0]-left[1] for left, right in zip(windows, windows[1:]))
    longest = max([windows[0][0], SPAN-windows[-1][1], *gaps])
    return [100*covered/SPAN, longest, sum(gaps)/len(gaps) if gaps else None,
            gaps[ceil(.95*len(gaps))-1] if gaps else None, len(windows), peak, windows[0][0]]


def samples(votes, level):
    active = votes >= level
    edges = np.flatnonzero(np.diff(active, prepend=False, append=False))
    return (edges.reshape(-1, 2)*STEP).tolist()

def events(epoch, prop, state, site, xyz, up):
    delta = state - xyz
    coarse = (delta @ up)/np.linalg.norm(delta, axis=1) - np.sin(MASK)

    def margin(sec):
        date = epoch.shiftedBy(float(sec))
        pos = prop.getPosition(date, FIXED)
        return site.getElevation(pos, FIXED, date) - MASK

    # Independent roots of the elevation, checking possible sub-step grazing
    # passes with local peak searches. Include start and stop as hard edges.
    changes = np.flatnonzero(np.diff(coarse >= 0))
    peaks = np.flatnonzero((coarse[1:-1] < 0) & (coarse[1:-1] > -.001)
                           & (coarse[:-2] < coarse[1:-1]) & (coarse[2:] <= coarse[1:-1])) + 1
    edges = [0.] if coarse[0] >= 0 else []
    for i in changes:
        edges.append(brentq(margin, float(i*5), float(i*5+5), xtol=1.e-8))
    for i in peaks:
        a, b = float((i-1)*5), float((i+1)*5)
        peak = minimize_scalar(lambda t: -margin(t), bounds=(a,b), method='bounded')
        if peak.fun < 0:
            edges += [brentq(margin, a, peak.x, xtol=1.e-8), brentq(margin, peak.x, b, xtol=1.e-8)]
    if coarse[-1] >= 0:
        edges.append(float(SPAN))
    edges.sort()
    assert len(edges) % 2 == 0
    return list(zip(edges[::2], edges[1::2]))


def probe(epoch, solvers, fleet, lat, lon):
    place = GeodeticPoint(radians(lat), radians(lon), 0.)
    site = TopocentricFrame(EARTH, place, 'probe')
    xyz, up = sites(np.array([lat]), np.array([lon]))
    assert np.linalg.norm(EARTH.transform(place).toArray() - xyz[0]) < 1e-7
    assert np.linalg.norm(site.getZenith().toArray() - up[0]) < 1e-13
    contacts = [contact for solver, states in zip(solvers, fleet)
                for contact in events(epoch, solver, states, site, xyz[0], up[0])]
    # Evaluate active membership on each open partition, independent of
    # the workbook sweep. Simultaneous boundary changes cannot double count.
    edges = sorted({0., float(SPAN), *(t for contact in contacts for t in contact)})
    active = [sum(a <= (l+r)*.5 < b for a,b in contacts) for l,r in zip(edges,edges[1:])]
    for level in [1,2]:
        crossings = np.flatnonzero(np.diff(np.array(active)>=level, prepend=False, append=False))
        windows = np.array(edges)[crossings].reshape(-1,2).tolist()
        yield {'latitude':lat, 'longitude':lon, 'metrics':metrics(windows, max(active)), 'intervals':windows}


def main():
    epoch, records = read_inputs()
    print('Integrating 12 J2 trajectories with Orekit...', flush=True)
    solvers = [integrate(record, epoch) for record in records]
    times = [epoch.shiftedBy(float(t)) for t in range(0, SPAN+1, 5)]
    fleet = np.array([[list(solver.getPosition(date, FIXED).toArray()) for date in times] for solver in solvers])
    print('Computing complete 60 s midpoint reference...', flush=True)
    latitude, longitude, vote = counts_grid(fleet)
    probes = [int((lat+89.5)*360 + lon+179.5) for lat,lon in PROBES]
    sampled, summaries, sampled_intervals = {}, {}, {}
    for level in [1,2]:
        rows = [metrics(samples(x, level), int(x.max())) for x in vote]
        sampled[level] = rows
        sampled_intervals[level] = [samples(vote[i], level) for i in probes]
        summaries[level] = {
            'meanCoveragePct':float(np.average([row[0] for row in rows], weights=np.cos(np.radians(latitude)))),
            'locationsReached':sum(row[4] > 0 for row in rows),
            'qualifiedPasses':sum(row[4] for row in rows),
            'locationsWithRevisits':sum(row[2] is not None for row in rows)}
        print(level, summaries[level], flush=True)
    print('Computing independent topocentric event roots at 24 sites...', flush=True)
    refined = {1:[], 2:[]}
    for index in probes:
        for level, data in enumerate(probe(epoch, solvers, fleet, float(latitude[index]), float(longitude[index])), 1):
            refined[level].append(data)
    report = {'method':'Orekit 13.1.9 Cartesian Dormand-Prince 8(5,3), J2 only, TEME/GTOD, UTC as UT1, WGS84',
              'leapHash':sha256(leap).hexdigest(), 'epoch':str(epoch), 'maskDeg':10,
              'spacingDeg':1, 'stepSeconds':STEP, 'windowSeconds':SPAN, 'columns':COLUMNS,
              'order':'latitude -89.5 to 89.5, inner longitude -179.5 to 179.5. Times in seconds from epoch.',
              'summary':summaries, 'refined':refined, 'sampledIntervals':sampled_intervals, 'sampled':sampled}
    path = HERE / 'meridian-reference.json'
    path.write_text(json.dumps(report, allow_nan=False, separators=(',',':'))+'\n', encoding='utf8')
    print(path, flush=True)


if __name__ == '__main__':
    main()

