"""External eclipse check for the Blue Ridge demonstration, independent of Studio.

Install NumPy, SciPy, skyfield==1.55 and skyfield-data==7.0.0, then run
    python validation/check-lighting.py [--csv path/to/Lighting.csv]
For a fresh Studio run instead of the archived CSV, use
    node validation/studio-results.mjs .orbital-cache/studio.json
    python validation/check-lighting.py --studio .orbital-cache/studio.json
No downloads at runtime. Inputs are the authored orbit definition, epoch and
study endpoints. Only after all roots are solved do we read Studio's CSV.
References:
    https://rhodesmill.org/skyfield/planets.html
    https://docs.scipy.org/doc/scipy/reference/generated/scipy.integrate.solve_ivp.html
"""
from argparse import ArgumentParser
from datetime import datetime, timezone
from pathlib import Path
import csv
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache/light-check'
if (CACHE / 'skyfield').is_dir():
    sys.path.insert(0, str(CACHE))

import numpy as np
import scipy
from scipy.integrate import solve_ivp
from scipy.interpolate import CubicSpline
from scipy.optimize import brentq, minimize_scalar
from scipy.spatial.transform import Rotation
import skyfield
import skyfield_data
from skyfield.api import load, load_file
from skyfield.sgp4lib import TEME

STUDIES = ROOT / 'validation/inputs'
# Use the declared J2 and WGS84 constants of the designed spacecraft. All
# distances are km, all time offsets are SI seconds from the scenario epoch.
MU, J2 = 398600.4418, 1.08262999e-3
A, B, SUN_RADIUS = 6378.137, 6356.752314245179, 695700.
RADII = np.array([A, A, B])
LABELS = ('Full Earth shadow', 'Full sunlight', 'Partial Earth shadow')


def propagate(elements, span, max_step):
    rp, ra = A + elements['perigeeKm'], A + elements['apogeeKm']
    a, e = (ra + rp) / 2., (ra - rp) / (ra + rp)
    mean = np.deg2rad(elements['anomaly'])
    ecc = brentq(lambda x: x - e*np.sin(x) - mean, mean - 1., mean + 1.)
    eta = np.sqrt(1. - e*e)
    rot = Rotation.from_euler('ZXZ', [elements['raan'], elements['inclination'],
                                      elements['argument']], degrees=True)
    r = rot.apply([a*(np.cos(ecc) - e), a*eta*np.sin(ecc), 0.])
    v = np.sqrt(MU/a) * rot.apply([-np.sin(ecc), eta*np.cos(ecc), 0.]) / (1.-e*np.cos(ecc))

    def dynamics(_, state):
        pos, vel = state[:3], state[3:]
        r2 = pos @ pos
        q = 5.*pos[2]**2/r2
        multipliers = 1.5*J2*A*A/r2 * np.array([q-1., q-1., q-3.]) - 1.
        return np.concatenate((vel, MU*pos*multipliers/(r2**1.5)))

    result = solve_ivp(dynamics, [0., span], np.r_[r, v], method='DOP853',
                       rtol=3e-14, atol=1e-14, max_step=max_step, dense_output=True)
    if not result.success:
        raise RuntimeError(result.message)
    return lambda t: result.sol(t)[:3].T


def solar_models(epoch, span):
    # Avoid all network dependencies, including implicit ephemeris downloads.
    kernel = Path(skyfield_data.__file__).parent / 'data/de421.bsp'
    times = np.arange(-120., span + 240., 120.)
    start = load.timescale(builtin=True).from_datetime(epoch)
    t = start + times / 86400.
    data = load_file(str(kernel))
    try:
        earth, sun = data['earth'], data['sun']
        relative = (sun - earth).at(t)
        vectors = {
            'geometric_date': relative.frame_xyz(TEME).km.T,
            'geometric_epoch': (TEME.rotation_at(start) @ relative.xyz.km).T,
            'apparent_date': earth.at(t).observe(sun).apparent().frame_xyz(TEME).km.T,
        }
        return {key: CubicSpline(times, values) for key, values in vectors.items()}
    finally:
        data.close()


def norm(v):
    return np.linalg.norm(v, axis=-1)


def dot(v, w):
    return np.einsum('...i,...i->...', v, w)


def limb(position, direction):
    """Signed shortest angular distance to the WGS84 apparent limb.

    Scale the ellipsoid into a unit sphere. Every tangent point Q on it
    satisfies P.Q = 1 with the scaled observer P, i.e., a circle. Undo the
    scaling before minimizing sky separation over this circle. The sign is
    determined independently by the ray/ellipsoid intersection test.
    """
    p, s = position/RADII, direction/RADII
    r2 = p @ p
    center = p/r2
    u = s - center*(p @ s)
    u = u/norm(u)
    w = np.cross(p/np.sqrt(r2), u)
    radius = np.sqrt(1. - 1./r2)

    def square_angle_chord(phi):
        q = center + radius*(np.cos(phi)*u + np.sin(phi)*w)
        sight = q*RADII - position
        delta = sight/norm(sight) - direction
        return delta @ delta

    fit = minimize_scalar(square_angle_chord, bounds=(-np.pi, np.pi), method='bounded',
                          options={'xatol': 1.e-12})
    if not fit.success:
        raise RuntimeError(fit.message)
    covered = (p@s < 0.) and (p@s)**2 >= (s@s)*(r2 - 1.)
    return (-2. if covered else 2.) * np.arcsin(np.sqrt(fit.fun)/2.)


def contacts(position, sun, span, ellipsoid):
    # Identify center crossings independently of Studio on a two-second grid.
    # This example has long, non-grazing occultations. Reject near tangencies,
    # for which a center-crossing scan could miss standalone partial events.
    radii = RADII if ellipsoid else A
    grid = np.arange(0., span + 2., 2.)
    xyz = position(grid)
    p, s = xyz/radii, (sun(grid) - xyz)/radii
    margin = np.arccos(np.clip(-dot(p,s)/norm(p)/norm(s), -1., 1.)) - np.arcsin(1./norm(p))
    turns = np.where(np.diff(np.sign(np.diff(margin))))[0]+1
    if np.min(np.abs(margin[np.r_[0, turns, -1]])) < .01:
        raise ValueError('A grazing or clipped partial interval needs a denser search.')
    transitions = np.where(np.diff(np.signbit(margin)))[0]

    def gap(t, edge):
        r = position(t)
        d = sun(t) - r
        center = limb(r, d/norm(d)) if ellipsoid else (
            np.arctan2(norm(np.cross(r,d)), -dot(r,d)) - np.arcsin(A/norm(r)))
        return center - edge * np.arcsin(SUN_RADIUS/norm(d))

    roots = []
    for i in transitions:
        for edge in [-1., 1.]:
            roots.append(brentq(gap, max(0., grid[i]-30.), min(span, grid[i+1]+30.),
                                args=(edge,), xtol=1.e-8))
    edges = np.array([0., *sorted(roots), span])
    rows = []
    for start, stop in zip(edges, edges[1:]):
        mid = (start+stop)/2.
        label = LABELS[0] if gap(mid, -1.) < 0. else LABELS[1] if gap(mid, 1.) > 0. else LABELS[2]
        rows.append((label, start, stop))
    return rows


def read_studio(path, epoch):
    blue = json.loads(path.read_text(encoding='utf8'))['blue']
    if blue['start'] != round(epoch.timestamp()*1000.):
        raise ValueError('Unexpected Studio epoch.')
    names = dict(zip(('eclipse', 'sunlit', 'penumbra'), LABELS))
    rows = [(names[channel], (t0-blue['start'])/1000., (t1-blue['start'])/1000.)
            for channel, spans in blue['lighting'].items() for t0,t1 in spans]
    return sorted(rows, key=lambda r: r[1])


def read_csv(path, epoch):
    def seconds(text):
        return (datetime.fromisoformat(text.replace('Z', '+00:00')) - epoch).total_seconds()
    with path.open('r', encoding='utf-8-sig', newline='') as f:
        rows = [(r['Channel'].split(' · ')[0], seconds(r['Start UTC']), seconds(r['End UTC']))
                for r in csv.DictReader(f)]
    return sorted(rows, key=lambda r: r[1])


def totals(rows):
    return {label: round(sum(end-start for name,start,end in rows if name == label), 7)
            for label in LABELS}


def compare(measured, reference):
    if [r[0] for r in measured] != [r[0] for r in reference]:
        raise ValueError('Lighting interval count or order differs.')
    if any(abs(a[2] - b[1]) > 0.001 for a,b in zip(measured, measured[1:])):
        raise ValueError('Lighting rows have a gap or overlap.')
    errors = np.array([a[1]-b[1] for a,b in zip(measured[1:], reference[1:])])
    return {'max_abs_s': float(max(abs(errors))), 'rms_s': float(np.sqrt(np.mean(errors**2))),
            'mean_signed_s': float(errors.mean())}


def main():
    cli = ArgumentParser(description=__doc__)
    inputs = cli.add_mutually_exclusive_group()
    inputs.add_argument('--csv', type=Path, default=STUDIES/'Lighting.csv')
    inputs.add_argument('--studio', type=Path, help='Fresh output from validation/studio-results.mjs')
    cli.add_argument('--detail', type=Path, help='Optional CSV of each reference boundary in epoch seconds')
    cli.add_argument('--max-error', type=float, help='Fail if WGS84 geometric TEME-of-date error exceeds this many seconds')
    opts = cli.parse_args()
    project = json.loads((STUDIES/'Blue-Ridge.json').read_text(encoding='utf-8'))['project']
    record = project['records'][0]
    epoch = datetime.fromtimestamp(project['start']/1000., timezone.utc)
    span = (project['end'] - project['start'])/1000.
    elements = record[16]['definition']
    if record[2] != project['start'] or record[16]['propagator'] != 'j2' or elements['anomalyType'] != 'mean':
        raise ValueError('Expected an epoch-start J2 scenario with mean anomaly.')
    position = propagate(elements, span, 60.)
    denser = propagate(elements, span, 15.)
    grids = np.arange(0., span + 1., 60.)
    convergence = float(max(norm(position(grids) - denser(grids)))*1000.)
    solar = solar_models(epoch, span)
    models = {
        'sphere_geometric_date': contacts(denser, solar['geometric_date'], span, False),
        **{'WGS84_' + name: contacts(denser, sun, span, True) for name, sun in solar.items()},
    }
    measured = read_studio(opts.studio, epoch) if opts.studio else read_csv(opts.csv, epoch)
    baseline = models['WGS84_geometric_date']
    if measured[0][1] != 0. or measured[-1][2] != span:
        raise ValueError('Lighting rows do not cover the full study interval.')
    results = {'reference': 'JPL DE421', 'skyfield': skyfield.__version__, 'scipy': scipy.__version__,
               'epoch': epoch.isoformat(), 'transitions': len(baseline)-1,
               'max_DOP853_60_vs_15_s_m': convergence, 'studio_totals_s': totals(measured),
               'models': {key: {'totals_s': totals(rows), 'studio_minus_model': compare(measured, rows),
                                'model_minus_WGS84_geometric_date': compare(rows, baseline)}
                          for key,rows in models.items()}}
    print(json.dumps(results, indent=2))
    if opts.detail:
        with opts.detail.open('w', encoding='utf8', newline='') as f:
            writer = csv.writer(f)
            writer.writerow(['Enter phase', 'Studio', *models])
            for rows in list(zip(measured, *models.values()))[1:]:
                writer.writerow([rows[0][0], *(f'{r[1]:.8f}' for r in rows)])
    if opts.max_error is not None and compare(measured, baseline)['max_abs_s'] > opts.max_error:
        raise SystemExit('Lighting timing exceeds the specified tolerance.')


if __name__ == '__main__':
    main()
