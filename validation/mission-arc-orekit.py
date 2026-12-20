"""Matched-force check of the optional longer integration span.
Uses the same independent Orekit setup as advanced-orekit.py.
"""
import runpy
import json
from pathlib import Path

here = Path(__file__).resolve().parent
tools = runpy.run_path(str(here/'advanced-orekit.py'))
cfg = tools['CONFIG']
cfg['sampleSeconds'] = 86400
cfg['runs'] = [dict(orbit=key, id=key, hours=720, gravity=12, forces=['eop','sun','moon','srp'])
               for key in ('polar','meo')]
result = tools['campaign'](20.)
result['runs'] = {key:[rows[i] for i in (0,7,14,21,30)] for key,rows in result['runs'].items()}
result['settings'] = cfg
(here/'inputs'/'mission-arcs.json').write_text(json.dumps(result,allow_nan=False,separators=(',',':'))+'\n')
