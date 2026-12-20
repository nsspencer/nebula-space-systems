"""Run pointwise NRLMSISE-00 and Cartesian drag checks using the offline Orekit data.

Run python validation/drag-check.py [--detail .orbital-cache/drag.csv]
with the same environment as orekit-reference.py. No reference files are replaced.
"""
import argparse
import csv
from datetime import datetime, timezone
import json
from math import degrees, dist, hypot, radians
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache'
if (CACHE / 'orekit').is_dir():
    sys.path.insert(0, str(CACHE / 'orekit'))
import orekit_jpype

orekit_jpype.initVM()
from jpype import JArray, JDouble, JProxy
from orekit_jpype.pyhelpers import setup_orekit_data
from org.hipparchus.geometry.euclidean.threed import Vector3D
from org.orekit.bodies import CelestialBodyFactory, GeodeticPoint, OneAxisEllipsoid
from org.orekit.forces.drag import DragForce, IsotropicDrag
from org.orekit.frames import FramesFactory
from org.orekit.models.earth.atmosphere import NRLMSISE00, NRLMSISE00InputParameters
from org.orekit.models.earth.atmosphere.data import CssiSpaceWeatherData
from org.orekit.orbits import CartesianOrbit
from org.orekit.propagation import SpacecraftState
from org.orekit.time import AbsoluteDate, TimeScalesFactory
from org.orekit.utils import IERSConventions, PVCoordinates

DATA = CACHE / 'orekit-data.zip'
setup_orekit_data(str(DATA), False)
UTC = TimeScalesFactory.getUTC()
SUN = CelestialBodyFactory.getSun()
ITRF = FramesFactory.getITRF(IERSConventions.IERS_2010, True)
TEME = FramesFactory.getTEME()
EOP = FramesFactory.getEOPHistory(IERSConventions.IERS_2010, True)
EARTH = OneAxisEllipsoid(6378137., 1 / 298.257223563, ITRF)
CSSI = CssiSpaceWeatherData(CssiSpaceWeatherData.DEFAULT_SUPPORTED_NAMES)
FIXED = JProxy(NRLMSISE00InputParameters, dict={
    'getDailyFlux': lambda date: 150.,
    'getAverageFlux': lambda date: 150.,
    'getAp': lambda date: JArray(JDouble)([4.] * 7),
    'getMinDate': lambda: AbsoluteDate.PAST_INFINITY,
    'getMaxDate': lambda: AbsoluteDate.FUTURE_INFINITY,
})
# Straddle both daily Ap changes. Avoid placing samples exactly at model
# branch points where ITRF and geodetic roundoff can select opposite sides.
INSTANTS = ('20T02:35:00', '20T23:59:59', '21T00:00:00', '21T11:36:04',
            '21T23:59:59', '22T00:00:00', '22T17:31:25')
POINTS = ((0., 0., 159.99), (0., 0., 160.01), (51., -75., 239.99), (51., -75., 240.01),
          (86., 179., 312.), (-15., 44., 400.),
          (-60., -179., 449.99), (-60., -179., 450.01), (30., 95., 650.),
          (63., -4., 890.), (-28., 123., 950.), (1., 2., 975.), (-76., -61., 999.99))


def weather_csv():
    """Extract the raw observed daily values, leaving the lag to the app."""
    lines = ['DATE,F10.7_OBS,F10.7_OBS_CENTER81,AP_AVG,F10.7_DATA_TYPE']
    with ZipFile(DATA) as archive:
        name, = [p for p in archive.namelist() if p.endswith('/SpaceWeather-All-v1.2.txt')]
        for row in archive.read(name).decode('ascii').splitlines():
            if '2024 03 19 ' <= row < '2024 03 23 ':
                columns = row.split()
                lines.append(f'2024-03-{columns[2]},{columns[-3]},{columns[-2]},{columns[22]},OBS')
    if len(lines) != 5:
        raise ValueError('Expected four observed CSSI days in the Orekit archive')
    return '\n'.join(lines)


def reference(label, params):
    # Explicit UTC and mean solar time (UT hours + geographic longitude/15)
    # match the browser's NRLMSISE-00 inputs. Measure apparent time separately.
    model = NRLMSISE00(params, SUN, EARTH, UTC)
    mean = model.withLocalSolarTimeMode(NRLMSISE00.LocalSolarTimeMode.MEAN)
    apparent = model.withLocalSolarTimeMode(NRLMSISE00.LocalSolarTimeMode.APPARENT)
    drag = DragForce(mean, IsotropicDrag(1., 2.2))
    for instant in INSTANTS:
        iso = '2024-03-' + instant
        stamp = datetime.fromisoformat(iso).replace(tzinfo=timezone.utc)
        date = AbsoluteDate(iso, UTC)
        pole = EOP.getPoleCorrection(date)
        frame = dict(dut1Seconds=EOP.getUT1MinusUTC(date),
                     xpArcsec=degrees(pole.getXp()) * 3600,
                     ypArcsec=degrees(pole.getYp()) * 3600)
        values = ([CSSI.getDailyFlux(date), CSSI.getAverageFlux(date), CSSI.getAp(date)[0]]
                  if label == 'CSSI' else [150., 150., 4.])
        for lat, lon, alt in POINTS:
            point = EARTH.transform(GeodeticPoint(radians(lat), radians(lon), alt * 1000))
            pos = ITRF.getStaticTransformTo(TEME, date).transformPosition(point)
            # A tangential inertial velocity with eastward and northward components.
            east = Vector3D.crossProduct(Vector3D.PLUS_K, pos).normalize()
            north = Vector3D.crossProduct(pos.normalize(), east)
            vel = Vector3D(6000., east, 4500., north)
            orbit = CartesianOrbit(PVCoordinates(pos, vel), TEME, date, 3.986004418e14)
            state = SpacecraftState(orbit).withMass(100.)
            acc = drag.acceleration(state, drag.getParameters())
            yield dict(mode=label, iso=iso, ms=int(stamp.timestamp() * 1000), frame=frame,
                       state=[x / 1000 for v in (pos, vel) for x in v.toArray()],
                       lat=lat, lon=lon, km=alt, indices=values,
                       mean=mean.getDensity(date, point, ITRF),
                       apparent=apparent.getDensity(date, point, ITRF),
                       drag=list(acc.toArray()))


# Evaluate the public functions in Node. Subtract only the two-body acceleration
# using a second derivative evaluation, without duplicating the drag law.
STUDIO = """
import { readFileSync } from 'node:fs';
import { forceDerivative, massDensity } from './public/forces.mjs';
import { parseEnvironment } from './public/force-editor.mjs';
const { rows, csv } = JSON.parse(readFileSync(0, 'utf8'));
const weather = parseEnvironment(csv, 'weather', rows[0].ms);
const results = rows.map(({ ms, mode, frame, state, lat, lon, km }) => {
  const sec = ms % 86400000 / 1000;
  const doy = Math.floor((ms - Date.UTC(new Date(ms).getUTCFullYear(), 0, 1)) / 86400000) + 1;
  const daily = mode === 'CSSI' ? weather.find(row => row[0] === ms - sec * 1000).slice(1,4) : [150,150,4];
  const [f107, f107a, ap] = daily;
  const rho = massDensity(doy, sec, km, lat, lon, (24 + sec/3600 + lon/15) % 24, f107a, f107, ap);
  const settings = { ...frame, gravity: 0, srp: false, sun: false, moon: false, massKg: 100,
    cd: 2.2, dragAreaM2: 1, ...(mode === 'CSSI' ? {weather} : {f107, f107a, ap}) };
  const base = [], full = [];
  forceDerivative({ ...settings, drag: false })(ms, state, base);
  forceDerivative({ ...settings, drag: true })(ms, state, full);
  return {rho, daily, drag: [3,4,5].map(i => (full[i] - base[i]) * 1000)};
});
console.log(JSON.stringify(results));
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--detail', type=Path, help='Write per-point residuals as CSV')
    options = parser.parse_args()
    rows = list(reference('fixed', FIXED)) + list(reference('CSSI', CSSI))
    output = subprocess.run(['node', '--input-type=module', '-e', STUDIO], cwd=ROOT,
                            input=json.dumps(dict(rows=rows, csv=weather_csv())),
                            text=True, stdout=subprocess.PIPE, check=True)
    details = []
    for row, app in zip(rows, json.loads(output.stdout), strict=True):
        if app['daily'] != row['indices']:
            raise ValueError(f"Solar indices mismatch at {row['iso']}: {app['daily']} vs {row['indices']}")
        absolute = dist(row['drag'], app['drag'])
        details.append({
            **{key: row[key] for key in ('mode', 'iso', 'lat', 'lon', 'km')},
            'prior_f107': app['daily'][0], 'center_f107': app['daily'][1], 'ap': app['daily'][2],
            'orekit_mean_kg_m3': row['mean'], 'orekit_apparent_kg_m3': row['apparent'],
            'studio_kg_m3': app['rho'], 'density_relative': abs(app['rho'] / row['mean'] - 1),
            'solar_mode_relative': abs(row['apparent'] / row['mean'] - 1),
            **{f'orekit_drag_{axis}_m_s2': value for axis, value in zip('xyz', row['drag'])},
            **{f'studio_drag_{axis}_m_s2': value for axis, value in zip('xyz', app['drag'])},
            'drag_error_m_s2': absolute, 'drag_relative': absolute / hypot(*row['drag']),
        })
    if options.detail:
        with options.detail.open('w', newline='', encoding='utf8') as stream:
            writer = csv.DictWriter(stream, fieldnames=details[0].keys())
            writer.writeheader()
            writer.writerows(details)
    summary = {}
    for label in ('fixed', 'CSSI'):
        group = [row for row in details if row['mode'] == label]
        maxima = {key: max(row[key] for row in group)
                  for key in ('density_relative', 'solar_mode_relative', 'drag_error_m_s2', 'drag_relative')}
        summary[label] = dict(samples=len(group), maxima=maxima)
    print(json.dumps(summary, indent=2, allow_nan=False))
    # The Cartesian check includes frame conversion, subtracting central gravity
    # and the Greenwich midnight wrap. At 160.01 km on March 22, evaluating the
    # model at local solar hours 24 vs 0 alone changes density by 2.08 ppm.
    if any(row['density_relative'] > 1e-10 or row['drag_relative'] > 5e-6 for row in details):
        raise SystemExit('Orekit pointwise density or drag tolerance exceeded')


if __name__ == '__main__':
    main()
