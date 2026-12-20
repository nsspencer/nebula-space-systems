"""Quantify sensitivity of the Orekit reference itself to its step ceiling."""
from math import dist
from pathlib import Path
import json, runpy, sys

here = Path(__file__).resolve().parent
target = json.loads((here/'advanced-reference.json').read_text())
source = runpy.run_path(str(here/'advanced-orekit.py'))
coarse = (json.loads(Path(sys.argv[1]).read_text()) if len(sys.argv)>1 else source['campaign'](20.))
assert target['meta']['sha256'] == coarse['meta']['sha256']
assert target['meta']['maxStepSeconds'] == 8. and coarse['meta']['maxStepSeconds'] == 20.


def peak(a,b):
    assert [r[0] for r in a] == [r[0] for r in b]
    return max(dist(x[1:4], y[1:4]) for x,y in zip(a,b))


result = {}
for case in source['CONFIG']['runs']:
    key = case['id']
    samples = target['runs'][key]
    metrics = {'peak20vs8m': peak(samples, coarse['runs'][key])}
    if metrics['peak20vs8m'] > .001:
        refined = source['propagate'](case, 4.)
        metrics['peak8vs4m'] = peak(samples,refined)
    print(key,metrics,flush=True)
    result[key] = metrics
(here/'inputs/advanced-convergence.json').write_text(json.dumps(result,indent=2)+'\n')
