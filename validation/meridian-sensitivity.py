"""Full-grid, continuous-time sensitivity of Meridian vs 60 s midpoints.

Run after meridian-orekit.py with the same dependencies (SciPy >=1.15).
The dense ephemeris is independently integrated by Orekit. Search 60 s
intervals for bracketing and grazing events, solve event times on cubic
interpolants of 5 s Orekit samples, then verify all 24 probe histories
against the separate TopocentricFrame roots evaluated directly in Orekit.
Nothing computed by Nebula Space Systems enters the event search.
"""
import json
from pathlib import Path
import runpy

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.optimize import elementwise
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
api = runpy.run_path(str(HERE/'meridian-orekit.py'))
DATA, SPAN, MASK = (api[k] for k in ['DATA', 'SPAN', 'MASK'])
STEP = 60
SAMPLE = 5
DIMS = (12, SPAN//STEP + 1)
EDGE = np.sin(MASK)


def trajectory():
    epoch, records = api['read_inputs']()
    frames = np.arange(0, SPAN+1, SAMPLE)
    dates = [epoch.shiftedBy(float(t)) for t in frames]
    solvers = [api['integrate'](record, epoch) for record in records]
    fleet = np.array([[list(s.getPosition(t, api['FIXED']).toArray()) for t in dates] for s in solvers])
    splines = [CubicSpline(frames, xyz) for xyz in fleet]
    # The search bounds below apply specifically to Meridian. Check that
    # the actual modeled accelerations, speeds and radii are inside them.
    for spline in splines:
        assert np.min(np.linalg.norm(spline(frames), axis=1)) > 6879000
        assert np.max(np.linalg.norm(spline(frames), axis=1)) < 7000000
        assert np.max(np.linalg.norm(spline(frames, 1), axis=1)) < 9000
        assert np.max(np.linalg.norm(spline(frames, 2), axis=1)) < 10
    coeff = np.stack([spline.c.transpose(1,0,2) for spline in splines])
    return coeff, fleet[:, ::STEP//SAMPLE].reshape((-1, 3))


def solve_chunk(xyz, up, coarse, tree, coeff):
    """Return two lists of access intervals and the peak simultaneous counts."""
    # The 10 degree elevation horizon has slant range < 3000 km. Even
    # at 9 km/s both ends of a minute containing access lie within 3540 km.
    near = cKDTree(xyz).sparse_distance_matrix(tree, 3550000, output_type='coo_matrix')
    site, frame = near.row, near.col
    h = np.einsum('ij,ij->i', coarse[frame]-xyz[site], up[site]) - EDGE*near.data
    visible = np.zeros((len(xyz), *DIMS), bool)
    flat = visible.reshape(-1)
    offsets = site*tree.n+frame
    flat[offsets] = h >= 0

    def evaluate(t, s, sat, derivative=False):
        k = np.minimum((t/SAMPLE).astype(np.int32), SPAN//SAMPLE-1)
        x = (t - k*SAMPLE)[:,None]
        a, b, c, d = coeff[sat, k].transpose(1,0,2)
        ray = ((a*x + b)*x + c)*x + d - xyz[s]
        length = np.sqrt(np.einsum('ij,ij->i', ray, ray))
        if derivative:
            velocity = (3*a*x+2*b)*x+c
            return np.einsum('ij,ij->i', velocity, up[s]-EDGE*ray/length[:,None])
        return np.einsum('ij,ij->i', ray, up[s]) - EDGE*length

    def slope(t, s, sat):
        return evaluate(t, s, sat, True)

    def roots(fun, lo, hi, s, sat):
        if not len(s):
            return np.array([], float)
        ans = elementwise.find_root(fun, (lo, hi), args=(s, sat), tolerances={'xatol':1e-7})
        assert np.all(ans.success)
        return ans.x

    # h(t) = dot(ray,up) - sin(mask)*norm(ray). For altitudes > 500 km,
    # |h''| <= 10*(1+sin(mask)) + sin(mask)*9000^2/500000 < 41 m/s^2.
    # A missed positive peak (both endpoints negative) therefore requires
    # an endpoint within 41*30^2/2 m of the boundary. Use a 30 km guard.
    # h is concave near a pass: radial acceleration points down, and the
    # transverse velocity term in h'' is nonpositive for a positive mask.
    lost = offsets[(h < 0) & (h >= -30000)]
    base = np.unique(np.r_[lost[lost % DIMS[1] > 0]-1, lost[lost % DIMS[1] < DIMS[1]-1]])
    base = base[~flat[base] & ~flat[base+1]]
    s, sat, k = np.unravel_index(base, visible.shape)
    lo, hi = k*float(STEP), (k+1)*float(STEP)
    peaks = (slope(lo,s,sat) > 0) & (slope(hi,s,sat) < 0)
    lo, hi, s, sat = (v[peaks] for v in (lo,hi,s,sat))
    tp = roots(slope, lo, hi, s, sat)
    missed = evaluate(tp, s, sat) > 0
    lo, hi, s, sat, tp = (x[missed] for x in (lo,hi,s,sat,tp))

    # Bracket both sides of the recovered peaks as well as the ordinary
    # sign-changing events and clip visible arcs at analysis boundaries.
    cs, ca, ci = np.nonzero(np.diff(visible, axis=2))
    rising = ~visible[cs, ca, ci]
    site = np.r_[cs, s, s]
    time = roots(evaluate, np.r_[ci*float(STEP),lo,tp], np.r_[(ci+1)*float(STEP),tp,hi],
                 site, np.r_[ca,sat,sat])
    sign = np.r_[np.where(rising,1,-1), np.ones(len(s)), -np.ones(len(s))]
    head = np.nonzero(visible[:,:,0])[0]
    tail = np.nonzero(visible[:,:,-1])[0]
    site = np.r_[site, head, tail]
    time = np.r_[time, np.zeros(len(head)), np.full(len(tail),SPAN)]
    sign = np.r_[sign, np.ones(len(head)), -np.ones(len(tail))]
    order = np.lexsort((time,site))
    site, time, sign = site[order], time[order], sign[order].astype(int)
    count = np.cumsum(sign)
    last = np.r_[site[1:] != site[:-1], True] if site.size else np.array([],bool)
    assert np.all(count >= 0) and np.all(count[last] == 0)
    peak = np.zeros(len(xyz), int)
    np.maximum.at(peak,site,count)
    result = []
    for level in [1,2]:
        edge = (count >= level) != (count-sign >= level)
        ids = site[edge].reshape(-1,2)
        spans = time[edge].reshape(-1,2)
        assert np.all(ids[:,0] == ids[:,1]) and np.all(spans[:,1] >= spans[:,0])
        offsets = np.cumsum(np.bincount(ids[:,0], minlength=len(xyz)))
        result.append([span.tolist() for span in np.split(spans, offsets[:-1])])
    return result, peak, len(s)


def compare(rows, ref, level, latitude):
    weights = np.cos(np.radians(latitude))
    exact = np.array(rows, float)
    minute = np.array(ref['sampled'][str(level)], float)
    error = np.abs(minute-exact)
    weighted = float(np.average(exact[:,0], weights=weights))
    stats = dict(meanCoveragePct=weighted,
                 deltaMeanPct=weighted-ref['summary'][str(level)]['meanCoveragePct'],
                 locationsReached=int(np.sum(exact[:,4]>0)),
                 locationsWithRevisits=int(np.sum(exact[:,4]>1)),
                 locationsMissed=int(np.sum((exact[:,4]>0)&(minute[:,4]==0))),
                 locationsMissingRevisit=int(np.sum((exact[:,4]>1)&(minute[:,4]<=1))),
                 qualifiedPasses=int(np.sum(exact[:,4])),
                 affectedPassCounts=int(np.sum(exact[:,4] != minute[:,4])),
                 longestGapErrorOver60s=int(np.sum(error[:,1]>60)),
                 peakCountDifferences=int(np.sum(error[:,5] != 0)))
    for idx, name in enumerate(ref['columns']):
        valid = error[np.isfinite(error[:,idx]), idx]
        stats[name] = dict(comparable=len(valid), meanAbs=float(np.mean(valid)),
                           p95Abs=float(np.percentile(valid, 95)), maxAbs=float(np.max(valid)))
    return stats


def main():
    ref = json.loads((HERE/'meridian-reference.json').read_text(encoding='utf8'))
    print('Integrating 12 Orekit DP853 trajectories for full-grid event check...', flush=True)
    coeff, coarse = trajectory()
    tree = cKDTree(coarse)
    lat, lon = np.mgrid[-89.5:90:1, -179.5:180:1].reshape(2,-1)
    xyz, up = api['sites'](lat,lon)
    probe = {int((p['latitude']+89.5)*360 + p['longitude']+179.5):j
             for j, p in enumerate(ref['refined']['1'])}
    rows = {1:[], 2:[]}
    max_probe_error = 0.
    grazes = 0
    batch = 1440
    for i in range(0, len(xyz), batch):
        lists, peak, extra = solve_chunk(xyz[i:i+batch], up[i:i+batch], coarse, tree, coeff)
        grazes += extra
        for level, histories in enumerate(lists,1):
            for j, windows in enumerate(histories):
                rows[level].append(api['metrics'](windows, int(peak[j])))
                if i+j in probe:
                    expected = ref['refined'][str(level)][probe[i+j]]['intervals']
                    assert len(expected) == len(windows), (i+j, level, len(windows), len(expected))
                    if windows:
                        max_probe_error = max(max_probe_error,float(np.amax(np.abs(np.array(expected)-windows))))
        if (i//batch)%5==4:
            print(f'{i+len(peak):,} / {len(xyz):,} cells', flush=True)
    assert max_probe_error < 1e-4
    result = {'method':'WGS84 event roots on cubic splines of 5 s Orekit positions',
              'maxProbeBoundaryErrorS':max_probe_error,
              'grazingPassesBetweenMinuteEndpoints':grazes,
              'summary':{k:compare(v,ref,k,lat) for k,v in rows.items()}}
    print(json.dumps(result,indent=2))
    (DATA/'sensitivity.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf8')
    result.update(columns=ref['columns'], order=ref['order'], refined=rows)
    (DATA/'global-events.json').write_text(json.dumps(result,separators=(',',':'),allow_nan=False)+'\n',encoding='utf8')


if __name__ == '__main__':
    main()
