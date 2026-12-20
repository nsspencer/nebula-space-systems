"""Reduce local IERS finals A bulletins to four surrounding days per GMAT epoch."""
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json

root = Path(__file__).resolve().parents[1]
inputs = root / 'validation/inputs'
cache = root / '.orbital-cache/orekit-eop'
utc = timezone.utc
fixture = json.loads((inputs / 'gmat-stanford-reference.json').read_text())
mjd = {int(datetime.fromisoformat(r['epoch_utc']).replace(tzinfo=utc).timestamp() // 86400) + 40587
       for r in fixture['frames']}
days = {day + offset for day in mjd for offset in (-1, 0, 1, 2)}
out = {'hashes': {}, 'tables': {}}
files = []
for source in ('finals.all', 'finals2000A.all'):
    data = (cache / source).read_bytes()
    out['hashes'][source] = hashlib.sha256(data).hexdigest()
    files.append({int(float(r[7:15])):r for r in data.decode().splitlines() if len(r) >= 125 and int(float(r[7:15])) in days})
for day in sorted(mjd):
    group = out['tables'][day] = []
    for d in range(day-1, day+3):
        old, new = (f[d] for f in files)
        assert new[16] == new[57] == 'I'
        group.append([(d-40587)*86400000, float(new[58:68]), float(new[18:27]), float(new[37:46]), 'OBS',
                      *[float(row[start:start+9])/1000 for row in (old,new) for start in (97,116)]])

# Independent adjudication of frame differences on the same GMAT inputs.
import sys
import os
from importlib.metadata import version
if sys.platform == 'win32' and not os.getenv('JAVA_HOME'):
    os.environ['JAVA_HOME'] = str(next(Path(os.environ['ProgramFiles']).glob('Java/jdk-*/bin/server/jvm.dll')).parents[2])
sys.path.insert(0, str(root / '.orbital-cache/orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
from org.orekit.frames import FramesFactory
from org.orekit.time import AbsoluteDate, TimeScalesFactory
from org.orekit.utils import IERSConventions, PVCoordinates
from org.hipparchus.geometry.euclidean.threed import Vector3D
import math

setup_orekit_data(str(cache), False)
utc = TimeScalesFactory.getUTC()
convention = IERSConventions.IERS_2010
history = FramesFactory.getEOPHistory(convention, True)
source = FramesFactory.getGCRF()
out['orekit'] = version('orekit-jpype')
out['frames'] = []
out['observed'] = {}
arcseconds = 180 * 3600 / math.pi
for day,group in out['tables'].items():
    observed = out['observed'][day] = []
    for ms,*_ in group:
        date = AbsoluteDate(datetime.fromtimestamp(ms/1000, timezone.utc).strftime('%Y-%m-%dT00:00:00'),utc)
        pole = history.getPoleCorrection(date)
        dx, dy = history.getNonRotatinOriginNutationCorrection(date)
        dp, de = history.getEquinoxNutationCorrection(date)
        observed.append([ms, history.getUT1MinusUTC(date), pole.getXp()*arcseconds, pole.getYp()*arcseconds, 'OBS',
                         dp*arcseconds, de*arcseconds, dx*arcseconds, dy*arcseconds])
for row in fixture['frames']:
    epoch = AbsoluteDate(row['epoch_utc'],utc)
    pv = PVCoordinates(Vector3D(*row['r_gcrf']),Vector3D(*row['v_gcrf']))
    result = {'epoch':row['epoch_utc']}
    for key, frame in [('EME2000',FramesFactory.getEME2000()),('ITRF',FramesFactory.getITRF(convention,True))]:
        state = source.getTransformTo(frame,epoch).transformPVCoordinates(pv)
        result[key] = list(state.getPosition().toArray())+list(state.getVelocity().toArray())
    out['frames'].append(result)
(inputs / 'gmat-eop.json').write_text(json.dumps(out,indent=2)+'\n')
