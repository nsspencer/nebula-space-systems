"""Compute prior spacecraft properties using only the 1 March Swarm L1B files.

Requires NumPy and cdflib. Use for predictions starting after 1 March 2024 UTC.
The projected areas are estimates for a constant-area force model.
"""
from hashlib import sha256
from pathlib import Path
from subprocess import run
from zipfile import ZipFile
import json
import os
import sys

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache/truth-science'
OUT = ROOT / 'validation/inputs/swarm-parameters.json'
sys.path.insert(0, str(CACHE/'libs'))
import cdflib
import numpy as np

BASE = 'https://swarm-diss.eo.esa.int/?do=download&file=swarm/Level1b/Latest_baselines/SC_xDYN'


def properties(letter):
    filename = f'SW_OPER_SC_{letter}DYN_1B_20240301T000000_20240301T235959_0601'
    url = f'{BASE}/Sat_{letter}/{filename}.CDF.ZIP'
    file = CACHE/f'swarm-{letter.lower()}-dyn.zip'
    if not file.exists():
        run(['curl.exe' if os.name=='nt' else 'curl','-fsSL','--retry','3','--max-time','60',
             url,'-o',str(file)],check=True)
    with ZipFile(file) as z:
        cdf = CACHE/(filename+'_MDR_SC_DYN.cdf')
        cdf.write_bytes(z.read(cdf.name))
    state = cdflib.CDF(cdf)
    assert state.varattsget('m_SC')['UNITS']=='kg'
    mass = state.varget('m_SC')
    assert len(mass)==86400 and 350 < np.nanmedian(mass) < 470
    # x in the reported orbit frame points forward. Sum only the faces
    # exposed in this direction. Neutral winds and side-slip are excluded.
    panels = [state.varget('A_'+side) for side in ('head','right','left','down')]
    projected = np.maximum(np.stack(panels)[:,:,0],0).sum(axis=0)
    # Equivalent Cr*A from modelled spacecraft-frame acceleration projected
    # opposite to the Sun. Use nominal 1 au pressure as an approximation.
    away = -np.sum(state.varget('a_Sun')*state.varget('e_Sun'),axis=1)
    illum = np.isfinite(away) & (away>1.e-10) & (away<1.e-6)
    return dict(url=url,sha256=sha256(file.read_bytes()).hexdigest(),
                medianMassKg=round(float(np.nanmedian(mass)),3),
                medianProjectedAreaM2=round(float(np.nanmedian(projected)),3),
                meanApproxCrAreaM2=round(float(np.nanmean((away*mass)[illum])/4.56e-6),5),
                sunlitCount=int(illum.sum()))


if __name__=='__main__':
    CACHE.mkdir(exist_ok=True,parents=True)
    info={ 'source':'ESA Swarm Level 1B SC_xDYN 0601, 1 March 2024 UTC',
           'assumptions':'Along-track positive face projection. Solar area times Cr from mean sunlit pressure acceleration with nominal 1 au flux.',
           'objects':{'SW'+c:properties(c) for c in 'AB'} }
    if OUT.exists():
        expected=json.loads(OUT.read_text())['objects']
        assert all(o['sha256']==expected[c]['sha256'] for c,o in info['objects'].items())
    OUT.write_text(json.dumps(info,indent=2,allow_nan=False)+'\n')
    print(info)
