"""Generate the browser response from native SHIELDOSE-2, then create
separate native comparison fixtures. Run from the project root with
SpacePy 0.8.0 installed. No native library is required in the application.
References: https://prbem.github.io/IRBEM/api/radiation_models.html
            https://nvlpubs.nist.gov/nistpubs/Legacy/IR/nistir5477.pdf
"""
import base64
import ctypes as ct
import json
from pathlib import Path
import sys
import time

import numpy as np
import spacepy
import spacepy.irbempy as ir

ROOT = Path(__file__).resolve().parents[1]
COLS = ('solar', 'proton', 'electron', 'brems', 'total')
GEOMETRY = {'semi': (0, 1), 'slab': (1, 1), 'sphere': (2, 2)}
I, D = ir.int4, ir.real8


def _native(z, e, p, s, ne=1001, np_=1001):
    """Direct IRBEM call with independent JMAX and NPTS, in mm Al.
    Pin tau and EUNIT to 1 so the provided numbers are /cm²/MeV fluences.
    """
    assert 3 <= len(z) <= 71
    assert all(3 <= len(row[0]) <= 301 and len(row[0]) == len(row[1]) for row in (s, p, e))
    assert 3 <= ne <= 1001 and 3 <= np_ <= 1001
    out = [np.zeros((71, 3), order='F') for i in range(5)]
    inputs = [I(3), I(3), I(len(z)), I(3), (D * 71)(*z),
              D(s[0][0]), D(s[0][-1]), D(p[0][0]), D(p[0][-1]), I(np_),
              D(e[0][0]), D(e[0][-1]), I(ne),
              I(len(s[0])), I(len(p[0])), I(len(e[0])), D(1), D(1)]
    arrays = [(D * 301)(*data) for row in (s, p, e) for data in row]
    ir.irbemlib.shieldose2(*inputs, *arrays,
                           *(x.ctypes.data_as(ct.POINTER((D * 3) * 71)) for x in out))
    return np.stack(out, axis=-1)[:len(z)]


def reference(depths, electron=None, proton=None, solar=None, geometry='sphere'):
    """Return rad(Si) dictionaries at requested depths from IRBEM itself.
    Spectra are optional (energy [MeV], differential fluence [/cm²/MeV]).
    Native log splines require positive samples. Trim zero tails, retain a
    negligible floor in isolated holes, and zero absent components exactly.
    """
    col, scale = GEOMETRY[geometry]
    active = {}
    def prepare(spec, key):
        if spec is None:
            return None
        x, y = map(lambda v: np.asarray(v, dtype=float), spec)
        if len(x) != len(y) or np.any(y < 0) or np.any(np.diff(x) <= 0):
            raise ValueError('Require ascending energies and nonnegative fluences')
        pos = np.flatnonzero(y > 0)
        if not len(pos):
            return None
        first, last = pos[0], pos[-1]+1
        if last-first < 3:
            raise ValueError('Need a positive spectral range with at least three values')
        active[key] = True
        return (x[first:last], np.maximum(y[first:last], y.max()*1e-40))
    e = prepare(electron, 'electron')
    p = prepare(proton, 'proton')
    s = prepare(solar, 'solar')
    active['brems'] = active.get('electron', False)
    e = e or ([.05, 1, 7], [1, 1, 1])
    p = p or s or ([.1, 10, 300], [1, 1, 1])
    s = s or p
    # Center each requested depth on the same uniform logarithmic stencil.
    # IRBEM differentiates ln D versus ln z for the sphere. Inserting new
    # depths into an existing grid can create nearly duplicate neighbors and
    # strongly amplify the quadrature noise. Each result here is independent
    # of any other requested depth. Geometry mapping above doubles native K3.
    result = []
    for depth in depths:
        z = depth * np.exp(np.arange(-6,7)*.1)
        vals = _native(z, e, p, s)[6, col] * scale
        row = {key: float(v) if active.get(key) else 0. for key, v in zip(COLS[:-1], vals)}
        row['total'] = sum(row.values())
        result.append(row)
    return result


def make_edges(bounds, resolution=.019):
    intervals = []
    for a, b in zip(bounds, bounds[1:]):
        n = int(np.ceil(np.log(b/a)/resolution))
        intervals.extend(np.geomspace(a, b, n+1)[:-1])
    return np.array(intervals + [bounds[-1]])


def mesh(edges, n):
    # A uniform subgrid resolves abrupt proton cutoffs reliably.
    a = np.log(edges[:-1])[:,None]
    b = np.log(edges[1:])[:,None]
    u = a + (b-a)*((np.arange(n)+.5)/n)
    return np.exp(u.reshape(-1))


def mono(energy):
    # Three integration nodes in a width 2e-6 logarithmic interval.
    # The falling spectrum is constant within it and its integral is
    # exactly unity under the native Simpson rule in ln(E).
    lo, hi = energy * np.exp(-1e-6), energy * np.exp(1e-6)
    weight = 3 / (np.log(hi/lo)/2 * (lo+4*energy+hi))
    return ([lo, energy, hi], [weight]*3)


def generate():
    """Tabulate numerical responses, no library code or source database."""
    start = time.perf_counter()
    # Lock the AP8 / AE8 end points to bin edges, including imported cases.
    e_edges = make_edges([.01, .05, 7, 10])
    p_edges = make_edges([.1, 300, 1000])
    n = 32
    en, pn = mesh(e_edges, n), mesh(p_edges, n)
    zz = np.geomspace(.04, 62.5, 213)
    ee, pp = len(en), len(pn)
    e = np.empty((4, len(zz), ee))
    p = np.empty((1, len(zz), pp))
    for k in range(0, len(zz), 71):
        zs = zz[k:k+71]
        for j in range(max(ee, pp)):
            pe = mono(pn[min(j, pp-1)])
            q = _native(zs, mono(en[min(j, ee-1)]), pe, pe, ne=3, np_=3)
            if j < ee:
                e[:,k:k+71,j] = q[:,:2,2:4].reshape(len(zs),4).T
            if j < pp:
                p[0,k:k+71,j] = q[:,0,1]
        print('Depth block', k, 'elapsed', round(time.perf_counter()-start,1), flush=True)
    def pack(matrix):
        response = matrix.reshape(*matrix.shape[:2],-1,n).mean(axis=-1)
        # INUC=3's neutron spline can undershoot just above its onset,
        # yielding tiny negative monoenergetic tails beyond proton range.
        # Reject any larger anomaly. Zero those nonphysical responses.
        assert np.all(np.isfinite(response)) and np.min(response) >= -2e-13
        # -32 to 0 orders of magnitude at <0.06% relative quantization.
        code = np.maximum(0, np.rint((np.log10(np.maximum(response,1e-32))+32)*2047))
        assert np.max(code) <= 65535
        return base64.b64encode(code.astype('<u2').tobytes()).decode()
    path = ROOT / 'public/radiation-response.mjs'
    data = dict(depths=zz.tolist(), electrons=e_edges.tolist(), protons=p_edges.tolist(),
                electron=pack(e), proton=pack(p))
    path.write_text('// Generated by validation/radiation-transport.py from SpacePy '
                    +spacepy.__version__+' IRBEM. Silicon, INUC=3.\nexport default '
                    +json.dumps(data,separators=(',',':'))+';\n', encoding='utf8')
    print('Wrote', path, path.stat().st_size, 'bytes')


if __name__ == '__main__' and '--build' in sys.argv:
    generate()


def benchmarks():
    """No training data. Direct 1001-point transport for broad spectra."""
    start = time.perf_counter()
    e = np.geomspace(.05, 7, 64)
    p = np.geomspace(.1, 300, 64)
    s = np.geomspace(1, 1000, 101)
    king = np.linspace(30, 200, 101)
    wide = np.geomspace(.01, 10, 96)
    examples = [
        ('Exponential electrons', (e, 1.8e12*np.exp(-e/.4)), None, None),
        ('Two electron temperatures', (wide, 8e12*np.exp(-wide/.11) + 4e9*np.exp(-wide/1.4)), None, None),
        ('Power-law protons', None, (p, 1e9*p**-1.3), None),
        ('Soft trapped protons', None, (p, 1.1e10*np.exp(-p/15)/(1+p/2)), None),
        ('Solar protons with rollover', None, None, (s, 7e9*s**-1.15*np.exp(-s/58))),
        ('King event 30 to 200 MeV', None, None, (king, 7.9e9/26.5*np.exp((30-king)/26.5))),
        ('Three components', (e, 1.2e10*e**-.45*np.exp(-e/.7)), (p, 1.8e9*np.exp(-p/68)/(3+p)**1.29),
         (s, 1.3e9*s**-1.05*np.exp(-s/24))),
    ]
    depths = [.05, .1, .26, .5, 1, 1.55, 2, 2.54, 3, 5, 7.5, 10, 15, 20, 35, 50]
    cases = []
    for name, electrons, trapped, solar in examples:
        spectra = {name: dict(energy=row[0].tolist(), fluence=row[1].tolist())
                   for name, row in (('electron', electrons), ('proton', trapped), ('solar', solar))
                   if row is not None}
        geometry = {shape: reference(depths, electrons, trapped, solar, shape) for shape in GEOMETRY}
        cases.append(dict(name=name, spectra=spectra, reference=geometry))
    fixture = dict(model='IRBEM SHIELDOSE-2', spacepy=spacepy.__version__, detector=3, nucmeth=3,
                   integrationPoints=1001, units='rad(Si)', depths=depths, cases=cases)
    path = ROOT / 'validation/radiation-transport.json'
    path.write_text(json.dumps(fixture, indent=1, allow_nan=False)+'\n', encoding='utf8')
    print('Wrote', len(examples)*len(depths)*len(GEOMETRY), 'native cases in', round(time.perf_counter()-start,2), 's')


if __name__ == '__main__' and '--benchmark' in sys.argv:
    benchmarks()
