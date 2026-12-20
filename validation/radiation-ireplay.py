"""Cross-check an AE9 mission spectrum with native SpacePy and SHIELDOSE-2.
Use the original public cumulative examples listed in RADIATION-IRENE.md.
This is a file replay, not an execution of the AFRL model.
"""
from pathlib import Path
import json, os, runpy
root = Path(__file__).resolve().parents[1]
cache = root/'.orbital-cache/radiation'
os.environ['SPACEPY'] = str(cache)
from spacepy.ae9ap9 import readFile
reference = runpy.run_path(str(root/'validation/radiation-transport.py'))['reference']
result = []
depths = [.25,.5,1,2,2.54,3,5,8,10,20]
for label in [75,95]:
    file = f'Run1.AE9.CLoutput_mc_fluence_agg_pctile_{label}.txt'
    data = readFile(str(cache/file))
    table = reference(depths, electron=(data['Energy'],data['Fluence'][-1]))
    result.append(dict(file=file, depths=depths, doses=table))
(root/'validation/radiation-ireplay.json').write_text(json.dumps(result,indent=1,allow_nan=False)+'\n',encoding='utf8')
