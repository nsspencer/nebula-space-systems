"""Independent 48 h reference, compiled from authored elements and public data.

No Orbital Field files, state vectors, windows or burn guesses enter these
calculations. The two imported reference modules are Orekit/SciPy only.
"""
from pathlib import Path
from math import radians, degrees, sin
from types import SimpleNamespace
from scipy.optimize import brentq, minimize_scalar
import json
import runpy

HERE = Path(__file__).resolve().parent
ref = runpy.run_path(str(HERE / 'tidewatch-orekit.py'))
ref['arc'].__globals__['GRAVITY'] = ref['field']()
from tidewatch_geometry import geometry
from org.orekit.frames import TopocentricFrame
from org.orekit.bodies import GeodeticPoint
from org.orekit.utils import PVCoordinates
from org.hipparchus.geometry.euclidean.threed import Vector3D
import numpy as np

CFG = SimpleNamespace(max_step=8., tides='elastic')
T0, INERTIAL, TEME = ref['START'], ref['GCRF'], ref['TEME']
SITES = [(37.93, -75.47, 0.), (68.36, -133.72, 50.)]
DESIGN = [(285., 270.), (281., 30.), (289., 150.)]
SPAN = 48 * 3600


def terminal(pv, site):
    lat, lon, height = site
    frame = TopocentricFrame(ref['EARTH'], GeodeticPoint(radians(lat), radians(lon), height), 'station')
    def elevation(t):
        return degrees(frame.getElevation(pv(t).getPosition(), INERTIAL, T0.shiftedBy(float(t))))
    def crossings(mask, times):
        edges = []
        for t in times:
            current = elevation(t) >= mask
            if not edges and t == times[0] and current:
                edges.append(float(t))
            if t != times[0] and current != previous:
                edges.append(brentq(lambda s:elevation(s)-mask, last, t, xtol=1.e-7))
            last, previous = t, current
        if current:
            edges.append(float(t))
        return list(zip(edges[::2], edges[1::2]))
    intervals = crossings(10., range(0, SPAN+1, 15))
    # A constructed near-tangent pair with a sub-step pass and no pass.
    a,b = next((a,b) for a,b in intervals if a>0 and b<SPAN)
    peak = minimize_scalar(lambda t:-elevation(t), bounds=(a,b), method='bounded', options={'xatol':1.e-8})
    t = float(peak.x)
    mask = -peak.fun - .0001
    graze = crossings(mask, [t-15,t,t+15])
    assert len(graze)==1 and graze[0][1]-graze[0][0]<10
    assert not crossings(mask+.0002, [t-15,t,t+15])
    return dict(intervals=intervals, grazing=dict(time=t,mask=mask,edges=graze[0]))


def covariance():
    # Transform each trial to GCRF *after* varying a Cartesian TEME component.
    # Use a separate, unmanoeuvred orbit and SI position/velocity uncertainties.
    epoch = ref['KeplerianOrbit'](6853137.,0.,radians(97.55),0.,radians(285.),radians(270.),
                                  ref['PositionAngleType'].MEAN,TEME,T0,ref['MU'])
    origin = np.array(ref['vector'](epoch.getPVCoordinates(TEME)))
    until = T0.shiftedBy(1800.)
    def propagate(delta):
        x = list(map(float, origin + delta))
        initial = PVCoordinates(Vector3D(*x[:3]),Vector3D(*x[3:]))
        gcrf = TEME.getTransformTo(INERTIAL,T0).transformPVCoordinates(initial)
        prop = ref['engine'](gcrf,T0,145.,CFG)
        return np.array(ref['vector'](prop.propagate(until).getPVCoordinates(TEME)))
    steps = np.array([2.,2.,2.,.002,.002,.002])
    sigmas = np.array([25.,25.,25.,.02,.02,.02])
    stm = np.array([(propagate(dx)-propagate(-dx))/(2*h) for dx,h in zip(np.diag(steps),steps)]).T
    return dict(seconds=1800,sigmaM=25,sigmaMps=.02,matrix=(stm@np.diag(sigmas**2)@stm.T).tolist())


def union(rows):
    windows=[]
    for a,b in sorted(rows):
        if windows and a<=windows[-1][1]:
            windows[-1][1]=max(b,windows[-1][1])
        else:
            windows.append([a,b])
    return windows


def build():
    fleet=[]
    for raan,anomaly in DESIGN:
        print('reference',raan,anomaly,flush=True)
        pv,data=ref['arc'](CFG,raan=raan,anomaly=anomaly,bracket=(5.,35.))
        scene=geometry(pv,T0,ref['ITRF'],ref['SUN'],search_step=.5,spacings=(1.,),record_dark=True)
        cells=scene['grids'][0]['cells']
        terminals=[terminal(pv,site) for site in SITES]
        fleet.append(dict(raan=raan,anomaly=anomaly,burns=data['burns'],states=data['states'][::12],
                          cells=cells,terminals=terminals))
    merged=[]
    for group in zip(*(r['cells'] for r in fleet)):
        lat=group[0]['latitude']
        merged.append(dict(weight=sin(radians(lat+.5))-sin(radians(lat-.5)),
                           windows=union(w for c in group for w in c['intervals']),
                           pointed=any(c.get('unfiltered') for c in group)))
    total = sum(c['weight'] for c in merged)
    percent = 100*sum(c['weight'] for c in merged if c['windows'])/total
    print('union',sum(bool(c['windows']) for c in merged),percent,flush=True)
    output=dict(meta=ref['provenance'](CFG),epoch='2026-12-15T00:00:00Z',sites=SITES,fleet=fleet,
                areaPct=percent,merged=merged,uncertainty=covariance())
    (HERE/'fleet-reference.json').write_text(json.dumps(output,allow_nan=False,separators=(',',':'))+'\n')


if __name__=='__main__':
    build()
