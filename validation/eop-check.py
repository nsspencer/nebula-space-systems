"""Check Studio TEME to ECEF against two Orekit conventions, independent of propagation.

Run python validation/eop-check.py with the Orekit prerequisites in README.md.
Each input is the same synthetic inertial state at every epoch. Distances are
Euclidean norms in SI units. The matched rotation is also differentiated by
Hipparchus, independently of the hand-coded velocity terms in Studio.
"""
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import zipfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache'
if (CACHE / 'orekit').is_dir():
    sys.path.insert(0, str(CACHE / 'orekit'))
import orekit_jpype

orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.hipparchus.analysis.differentiation import UnivariateDerivative1 as Dual
from org.hipparchus.geometry.euclidean.threed import (
    FieldRotation, FieldVector3D, RotationConvention, RotationOrder, Vector3D)
from org.orekit.frames import FramesFactory
from org.orekit.time import AbsoluteDate, FieldAbsoluteDate, TimeScalesFactory
from org.orekit.utils import IERSConventions, PVCoordinates

START = '2024-03-20T00:00:00'
DAY = 86400
ARCSEC = 180 * 3600 / math.pi
STATES = [
    [7000000, 0, 0, 0, 7500, 0],
    [0, 7000000, 0, 0, 0, 7500],
    [0, 0, 7000000, 7500, 0, 0],
    [42164000, 0, 0, 0, 3074.66, 0],
]


def studio(samples, daily):
    # Production entry point in km and km/s. The same daily data and
    # epochs drive all comparisons. No Orekit reference PV enters Node.
    code = """
        import { readFileSync } from 'node:fs';
        import { normalizeForces, temeToEarthFixed } from './public/forces.mjs';
        const { daily, samples, states } = JSON.parse(readFileSync(0, 'utf8'));
        const settings = normalizeForces({ eop: daily });
        const vector = ([x,y,z]) => ({ x:x/1000, y:y/1000, z:z/1000 });
        const rows = samples.map(ms => states.map(pv => {
          const state = { position:vector(pv), velocity:vector(pv.slice(3)) };
          const {position:p, velocity:v} = temeToEarthFixed(state, ms, settings);
          return [p.x,p.y,p.z,v.x,v.y,v.z].map(x => x * 1000);
        }));
        process.stdout.write(JSON.stringify(rows));
    """
    data = {'daily': daily, 'samples': samples, 'states': STATES}
    result = subprocess.run(['node', '--input-type=module', '-e', code],
                            input=json.dumps(data), text=True, stdout=subprocess.PIPE,
                            check=True, cwd=ROOT)
    return json.loads(result.stdout)


def eop(history, date):
    pole = history.getPoleCorrection(date)
    return [history.getUT1MinusUTC(date), pole.getXp()*ARCSEC, pole.getYp()*ARCSEC]


def linear(a, b, seconds):
    # Daily interpolation in UTC on this leap-free interval.
    slope = (b-a)/DAY
    return Dual(a + seconds*slope, slope)


def rotation(gmst, date, dut, x, y):
    # Time derivatives in the dual components give 1 + d(UT1-UTC)/dt
    # for UT1 as well as the angular rates throughout the rotations.
    time = date.shiftedBy(dut)
    rot = FieldRotation(RotationOrder.YXZ, RotationConvention.VECTOR_OPERATOR,
                        x.divide(ARCSEC), y.divide(ARCSEC), gmst.value(time).negate())

    def apply(pv):
        vector = FieldVector3D(*[Dual(r, v) for r, v in zip(pv[:3], pv[3:])])
        out = rot.applyTo(vector).toArray()
        return [c.getValue() for c in out] + [c.getFirstDerivative() for c in out]

    return apply


def check():
    utc = TimeScalesFactory.getUTC()
    start = AbsoluteDate(START, utc)
    epoch_ms = start.toDate(utc).getTime()
    teme = FramesFactory.getTEME()
    iers = IERSConventions.IERS_2010
    history = FramesFactory.getEOPHistory(iers, True)
    frames = {'itrfSimple': FramesFactory.getITRF(iers, True),
              'itrfTidal': FramesFactory.getITRF(iers, False)}
    gmst = IERSConventions.IERS_1996.getGMSTFunction(utc)
    # One extra midnight gives a forward slope at the last sample.
    rows = [eop(history, start.shiftedBy(float(i*DAY))) for i in range(4)]
    if start.isBefore(history.getStartDate()) or start.shiftedBy(3.*DAY).isAfter(history.getEndDate()):
        raise ValueError('Orekit has no EOP for this interval')
    daily = [[epoch_ms + i*DAY*1000, *row, 'OBS'] for i, row in enumerate(rows)]
    equinox = FramesFactory.getEOPHistory(IERSConventions.IERS_1996, True)
    extended = [row + [angle * ARCSEC for angle in equinox.getEquinoxNutationCorrection(
        start.shiftedBy(float(i*DAY)))] for i, row in enumerate(daily)]
    offsets = range(0, 2*DAY+1, 3600)
    results = studio([epoch_ms + s*1000 for s in offsets], daily)
    corrected = studio([epoch_ms + s*1000 for s in offsets], extended)
    # The accessor name in Orekit 13.1.9 really is "Rotatin".
    modern = [row + [angle * ARCSEC for angle in history.getNonRotatinOriginNutationCorrection(
        start.shiftedBy(float(i*DAY)))] for i, row in enumerate(extended)]
    previous = start.shiftedBy(float(-DAY))
    modern.insert(0, [epoch_ms-DAY*1000, *eop(history, previous), 'OBS',
                     *[a * ARCSEC for a in equinox.getEquinoxNutationCorrection(previous)],
                     *[a * ARCSEC for a in history.getNonRotatinOriginNutationCorrection(previous)]])
    high_precision = studio([epoch_ms + s*1000 for s in offsets], modern)
    metrics = {}
    interpolation = [0., 0., 0.]
    for seconds, actual in zip(offsets, results, strict=True):
        date = start.shiftedBy(float(seconds))
        day, elapsed = divmod(seconds, DAY)
        now, following = rows[day:day+2]
        offset = Dual(0., 1.)
        instant = FieldAbsoluteDate(offset.getField(), date).shiftedBy(offset)
        # Use the same AbsoluteDate interpolation as the reference ITRF.
        # Orekit 13.1's field-valued pole interpolator can give slightly
        # different values. Estimate the right derivative at midnight.
        samples = [eop(history, date.shiftedBy(dt)) for dt in (0., 10., 20.)]
        direct = [Dual(a, (-3*a+4*b-c)/20) for a, b, c in zip(*samples)]
        daily_values = [linear(a, b, elapsed) for a, b in zip(now, following)]
        for j, (a, b) in enumerate(zip(daily_values, direct)):
            interpolation[j] = max(interpolation[j], abs(a.getValue()-b.getValue()))
        rotate = rotation(gmst, instant, *daily_values)
        with_orekit_eop = rotation(gmst, instant, *direct)
        transforms = {key: teme.getTransformTo(frame, date) for key, frame in frames.items()}
        for state, observed, enhanced, iau in zip(STATES, actual, corrected[seconds//3600],
                                                   high_precision[seconds//3600], strict=True):
            pv = PVCoordinates(Vector3D(*state[:3]), Vector3D(*state[3:]))
            references = {'matched': rotate(state), 'gmstOrekitInterpolation': with_orekit_eop(state)}
            for key, transform in transforms.items():
                fixed = transform.transformPVCoordinates(pv)
                references[key] = [*fixed.getPosition().toArray(), *fixed.getVelocity().toArray()]
                references[key+'WithPoleCorrection'] = references[key]
                references[key+'IAU2006'] = references[key]
            regime = 'LEO' if math.hypot(*state[:3]) < 40000000 else 'GEO'
            for key, fixed in references.items():
                peak = metrics.setdefault(regime, {}).setdefault(key, {'m': 0., 'm/s': 0.})
                for units, k in [('m', 0), ('m/s', 3)]:
                    sample = enhanced if key.endswith('WithPoleCorrection') else observed
                    if key.endswith('IAU2006'):
                        sample = iau
                    err = math.dist(fixed[k:k+3], sample[k:k+3])
                    if not math.isfinite(err):
                        raise ValueError(f'Non-finite {key} residual at {date}')
                    peak[units] = max(peak[units], err)
    print(json.dumps({'startUtc': START+'Z', 'samplesPerVector': len(results),
                      'daily': daily, 'maxDailyInterpolation': dict(zip(
                          ['dut1Seconds', 'xpArcsec', 'ypArcsec'], interpolation)),
                      'maxErrors': metrics}, indent=2))
    # Only the matched convention is a numerical equality test. Full ITRF
    # includes a different celestial pole path and, optionally, ocean tides.
    for regime, errors in metrics.items():
        if errors['matched']['m'] > .001 or errors['matched']['m/s'] > 1e-6:
            raise SystemExit(f'{regime} matched Earth rotation exceeded 1 mm or 1 µm/s')
        if errors['itrfSimpleWithPoleCorrection']['m'] > (.025 if regime == 'LEO' else .15):
            raise SystemExit(f'{regime} celestial pole correction exceeded ITRF tolerance')
        precise = errors['itrfSimpleIAU2006']
        if precise['m'] > (.001 if regime == 'LEO' else .005) or precise['m/s'] > 1e-5:
            raise SystemExit(f'{regime} IAU 2006 transform exceeded the Orekit comparison tolerance')


if __name__ == '__main__':
    with TemporaryDirectory() as folder, zipfile.ZipFile(CACHE / 'orekit-data.zip') as archive:
        for filename in ('tai-utc.dat', 'finals.all', 'finals2000A.all'):
            src, = [s for s in archive.namelist() if s.endswith('/' + filename)]
            (Path(folder) / filename).write_bytes(archive.read(src))
        setup_orekit_data(folder, False)
        check()
