"""Independent reference for the four authored examples. See validation/README.md."""
import csv
from datetime import datetime, timezone
from functools import lru_cache
from hashlib import sha256
import json
from math import radians, degrees, cos, pi, ceil
from pathlib import Path
import sys
import zipfile

from scipy.optimize import brentq, minimize_scalar

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache'
STUDIES = ROOT / 'validation/inputs'
if (CACHE / 'orekit').is_dir():
    sys.path.insert(0, str(CACHE / 'orekit'))
import orekit_jpype

orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.time import TimeScalesFactory, AbsoluteDate
from org.orekit.bodies import OneAxisEllipsoid, GeodeticPoint, CelestialBodyFactory
from org.orekit.frames import FramesFactory, TopocentricFrame
from org.orekit.orbits import OrbitType, KeplerianOrbit, PositionAngleType
from org.orekit.propagation.numerical import NumericalPropagator
from org.orekit.propagation.analytical import KeplerianPropagator
from org.orekit.propagation.analytical.tle import TLE, TLEPropagator
from org.orekit.propagation import SpacecraftState
from org.orekit.propagation.events import EclipseDetector
from org.orekit.forces.gravity import J2OnlyPerturbation
from org.hipparchus.ode.nonstiff import DormandPrince853Integrator

# Load only the leap seconds and DE440 kernel. The scenarios specify GMST
# rotation with UT1=UTC and no polar motion. Do not introduce live EOP.
DATA = CACHE / 'orekit-data.zip'
with zipfile.ZipFile(DATA) as archive:
    data_hashes = {}
    subset = CACHE / 'orekit-reference-data'
    subset.mkdir(exist_ok=True)
    for name in ('tai-utc.dat', 'lnxp1990.440'):
        src, = [s for s in archive.namelist() if s.endswith('/' + name)]
        buf = archive.read(src)
        (subset / name).write_bytes(buf)
        data_hashes[name] = sha256(buf).hexdigest()
setup_orekit_data(str(subset), False)
UTC = TimeScalesFactory.getUTC()
TEME = FramesFactory.getTEME()
FIXED = FramesFactory.getGTOD(False)
R, MU, J2 = 6378137., 3.986004418e14, 1.08262999e-3
EARTH = OneAxisEllipsoid(R, 1./298.257223563, FIXED)
STEP = 5


def read(name):
    return json.loads((STUDIES / (name + '.json')).read_text(encoding='utf8'))


def project(name):
    return read(name)['project']


def utc(ms):
    iso = datetime.fromtimestamp(ms/1000, timezone.utc).isoformat().split('+')[0]
    return AbsoluteDate(iso, UTC)


def propagator(p, height=None):
    # Construct the orbit independently from the authored elements, not
    # Studio's initial position, mean motion or downstream sample vectors.
    record, = p['records']
    spec = record[16]
    d = spec['definition']
    assert record[2] == p['start'] and d['anomalyType'] == 'mean'
    rp, ra = [R + 1000*(d[k] if height is None else height) for k in ('perigeeKm','apogeeKm')]
    elements = [radians(d[k]) for k in ('inclination','argument','raan','anomaly')]
    orbit = KeplerianOrbit((ra+rp)/2, (ra-rp)/(ra+rp), *elements,
                           PositionAngleType.MEAN, TEME, utc(record[2]), MU)
    if spec['propagator'] == 'two-body':
        return KeplerianPropagator(orbit)
    assert spec['propagator'] == 'j2'
    atol, rtol = NumericalPropagator.tolerances(1.e-6, orbit, OrbitType.CARTESIAN)
    solver = NumericalPropagator(DormandPrince853Integrator(1.e-4, 20., atol, rtol))
    solver.setOrbitType(OrbitType.CARTESIAN)
    solver.setInitialState(SpacecraftState(orbit))
    solver.addForceModel(J2OnlyPerturbation(MU, R, J2, TEME))
    output = solver.getEphemerisGenerator()
    solver.propagate(utc(p['end']))
    return output.getGeneratedEphemeris()


def intervals(f, span, step=STEP, minimum=0):
    # Recompute events on an independent time mesh, resolving crossings
    # continuously. Inspect local maxima for entirely sub-step contacts.
    samples = [(t, f(t)) for t in range(0, span+1, step)]
    assert samples[-1][0] == span
    peaks = []
    for (a,x),(b,y),(c,z) in zip(samples,samples[1:],samples[2:]):
        if x < y >= z and y < 0:
            peak = minimize_scalar(lambda t: -f(t), bounds=(a,c), method='bounded')
            if peak.fun < 0:
                peaks.append((peak.x, -peak.fun))
    points = sorted(samples + peaks)
    edges = [0.] if points[0][1] >= 0 else []
    for (a,x),(b,y) in zip(points,points[1:]):
        if (x >= 0) != (y >= 0):
            edges.append(brentq(f, a, b, xtol=1.e-8))
    if points[-1][1] >= 0:
        edges.append(float(span))
    assert len(edges) % 2 == 0
    return [(a,b) for a,b in zip(edges[::2],edges[1::2]) if b - a >= minimum]


def total(rows):
    return sum(b-a for a,b in rows)


def station(lat, lon, height_km=0):
    place = GeodeticPoint(radians(lat), radians(lon), height_km*1000.)
    return TopocentricFrame(EARTH, place, 'site')


class Run:
    def __init__(self, name, height=None):
        self.p = project(name)
        self.ms = self.p['start']
        self.epoch = utc(self.ms)
        self.span = (self.p['end'] - self.ms)//1000
        assert self.span == 86400
        self.prop = propagator(self.p, height)
        self.data = self.p['targets'][0]
        self.site = station(self.data['latitude'], self.data['longitude'], self.data['heightKm'])
        # Share only the fixed-frame positions across the many stations.
        self.mesh = {}

    def stamp(self, rows):
        return [[self.ms + 1000*a, self.ms + 1000*b] for a,b in rows]

    def at(self, t):
        date = self.epoch.shiftedBy(float(t))
        return date, self.prop.getPVCoordinates(date, TEME)

    def pv(self):
        result = []
        for t in range(0, self.span+1, 900):
            _, pv = self.at(t)
            result.append([self.ms+t*1000] + [x/1000. for vec in (pv.getPosition(), pv.getVelocity()) for x in vec.toArray()])
        return result

    def look(self, ms):
        date, pv = self.at((ms-self.ms)/1000)
        p = pv.getPosition()
        return [ms, self.site.getRange(p,TEME,date)/1000,
                self.site.getRangeRate(pv,TEME,date)/1000, degrees(self.site.getElevation(p,TEME,date))]

    def elevation(self, site, t):
        if t not in self.mesh:
            date = self.epoch.shiftedBy(float(t))
            self.mesh[t] = self.prop.getPosition(date, FIXED), date
        p, date = self.mesh[t]
        return degrees(site.getElevation(p, FIXED, date))

    def access(self, mask=10., minimum=0., site=None):
        return intervals(lambda t: self.elevation(site or self.site,t)-mask, self.span, minimum=minimum)

    def approach(self, t):
        date, pv = self.at(t)
        return min(degrees(self.site.getElevation(pv.getPosition(),TEME,date))-10.,
                   -self.site.getRangeRate(pv,TEME,date)/1000.-2.)

    def lighting(self):
        sun = CelestialBodyFactory.getSun()
        detector = EclipseDetector(sun, 695700000., EARTH)
        umbra, outer = detector.withUmbra(), detector.withPenumbra()
        @lru_cache(maxsize=20000)
        def light(t):
            state = self.prop.propagate(self.epoch.shiftedBy(float(t)))
            return umbra.g(state), outer.g(state)
        shadow = intervals(lambda t: -light(t)[0], self.span)
        full = intervals(lambda t: light(t)[1], self.span)
        phases = sorted(shadow + full)
        partial = [(x[1],y[0]) for x,y in zip(phases, phases[1:])]
        assert phases[0][0] == 0 and phases[-1][1] == self.span
        return dict(eclipse=self.stamp(shadow),sunlit=self.stamp(full),penumbra=self.stamp(partial))


def grid(run):
    cfg = run.p['coverageDefinitions'][0]['settings']
    assert cfg['grid']['polygon'] == [[-81,32],[-65,32],[-65,46],[-81,46]]
    assert cfg['stepSeconds'] == 60 and cfg['grid']['spacing'] == 2 and cfg['mask'] == 10
    cells, sampled = [], []
    for lat in range(33,46,2):
        for lon in range(-81,-65,2):
            site = station(lat,lon)
            rows = run.access(site=site)
            # Independent midpoint classification of every one-minute bin.
            coarse = []
            for t in range(0, run.span, 60):
                if run.elevation(site,t+30) >= 10:
                    if coarse and coarse[-1][1] == t:
                        coarse[-1][1] += 60
                    else:
                        coarse.append([t,t+60])
            for times,dest in ((rows,cells),(coarse,sampled)):
                longest = max(b-a for (_,a),(b,_) in zip([(0,0)]+times,times+[(run.span,run.span)]))
                dest.append(dict(lat=lat,lon=lon,access=run.stamp(times),
                                 coveragePct=total(times)/run.span*100,longestGapS=longest))
    def mean(grid):
        return sum(c['coveragePct']*cos(radians(c['lat'])) for c in grid)/sum(cos(radians(c['lat'])) for c in grid)
    return dict(grid=sampled, refinedGrid=cells, weightedMeanPct=mean(sampled), refinedWeightedMeanPct=mean(cells))


def scripting_eclipse():
    # Additional analytical SGP4 case in tests/scripting.test.mjs. Pass
    # unrounded elements directly rather than quantizing text TLE fields.
    run = Run('Coastal-link')
    run.epoch = AbsoluteDate('2026-03-20T12:00:00', UTC)
    run.ms = int(datetime(2026,3,20,12,tzinfo=timezone.utc).timestamp()*1000)
    tle = TLE(1,'U',2026,1,'A',0,1,run.epoch,15.5*2*pi/86400,0.,0.,.0001,
              radians(51.6),0.,radians(50),radians(70),1,0.)
    run.prop = TLEPropagator.selectExtrapolator(tle)
    return total(run.lighting()['eclipse'])/1000


def main():
    jar = str(KeplerianOrbit.class_.getProtectionDomain().getCodeSource().getLocation().getPath()).split('/')[-1]
    results = {'metadata':dict(orekit=jar,
                               dataSHA256=data_hashes, searchSeconds=STEP)}
    results['sgp4ShadowS'] = scripting_eclipse()
    print('SGP4 full shadow (s)',results['sgp4ShadowS'],flush=True)
    for key,name in [('blue','Blue-Ridge'),('coastal','Coastal-link'),('atlantic','Atlantic-imaging'),('coast','Coast-watch')]:
        print('Orekit',name,flush=True)
        run = Run(name)
        r = results[key] = dict(pv=run.pv())
        if key=='blue':
            with open(STUDIES/'Geometry.csv',encoding='utf8') as f:
                times = [round(datetime.fromisoformat(row['UTC']).timestamp()*1000) for row in csv.DictReader(f)]
            r.update(access=run.stamp(run.access(minimum=60)),geometry=list(map(run.look,times)),lighting=run.lighting())
        elif key=='coastal':
            rows = intervals(run.approach,run.span)
            # Match the report's first-in-state millisecond and five-second
            # cadence, retaining an independent check on both endpoints.
            r['approach'] = run.stamp(rows)
            r['samples'] = []
            for a,b in rows:
                lo,hi = run.ms+ceil(a*1000),run.ms+ceil(b*1000)
                for t in [*range(lo,hi,5000),hi]:
                    r['samples'].append([t,-run.look(t)[2]])
        elif key=='atlantic':
            r.update(access=run.stamp(run.access()),**grid(run))
        else:
            recipe=read('Bergen-recipe')
            masks,heights = [d['values'] for d in recipe['dimensions']]
            orbits = {h:Run(name,h) for h in heights}
            r['cases'] = []
            for mask in masks:
                for h in heights:
                    rows = orbits[h].access(mask,60)
                    r['cases'].append({'case':len(r['cases'])+1,'altitudeKm':h,'maskDeg':mask,'count':len(rows),
                                       'durationS':total(rows),'access':orbits[h].stamp(rows)})
    out = Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/'validation/orekit-reference.json'
    out.write_text(json.dumps(results,separators=(',',':'),allow_nan=False)+'\n',encoding='utf8')
    print(out)


if __name__=='__main__':
    main()
