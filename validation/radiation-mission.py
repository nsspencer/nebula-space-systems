"""Fly the actual sampled coordinates through native IRBEM and SHIELDOSE-2.
Run node validation/radiation-mission.mjs --tracks, then this script, then
node validation/radiation-mission.mjs. The browser loads no Python code.
"""
import json, runpy, time, os
from pathlib import Path
import numpy as np
base = Path(__file__).resolve().parents[1]
cache = base / '.orbital-cache/radiation'
os.environ['SPACEPY'] = str(cache)
belts = runpy.run_path(str(base/'validation/radiation-belts.py'))
reference = runpy.run_path(str(base/'validation/radiation-transport.py'))['reference']
depths = [.5, 1., 2.54, 5., 10.]
results = []
for case in json.loads((cache/'tracks.json').read_text(encoding='utf8')):
    t0=time.perf_counter()
    points = np.array(case.pop('track'))
    lat,lon,alt,dt = points.T
    flux=belts['fly'](lat,lon,alt,case['model'])
    spectra=[(belts[name+'MeV'],dt @ flux[name]) for name in ('electron','proton')]
    dose=reference(depths,*spectra)
    results.append(dict(**case, depths=depths,dose=dose,seconds=time.perf_counter()-t0,
                    fluence={key:list(s[1]) for key,s in zip(('electron','proton'), spectra)}))
    print(case['name'],case['model'],dose[2]['total'],flush=True)
out = base/'validation/radiation-mission.json'
out.write_text(json.dumps(results,indent=1,allow_nan=False)+'\n',encoding='utf8')
