"""Reproduce the EGM96 rows in force-data from NASA GMAT's tide-free coefficients."""
from pathlib import Path
from hashlib import sha256
import re, urllib.request

root = Path(__file__).resolve().parents[1]
path = root/'.orbital-cache/gmat-egm96.cof'
url = 'https://raw.githubusercontent.com/nasa/GMAT/main/application/data/gravity/earth/EGM96.cof'
if not path.exists():
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(urllib.request.urlopen(url, timeout=90).read())
assert sha256(path.read_bytes()).hexdigest() == '4735c9301e20ee8db09b6d0882a24671b327cd35ec5740ea497c8eeb43a39807'
rows = []
for line in path.read_text().splitlines():
    if not line.startswith('RECOEF'):
        continue
    n, m = map(int,line[6:14].split())
    if n > 48:
        break
    values = [float(x) for x in re.findall(r'[+-]?\d\.\d+E[+-]\d+',line[14:])]
    assert len(values) == (2 if m else 1)
    c,s = (values + [0.0])[:2]
    rows.append(f'  [{n}, {m}, {c}, {s}],')
assert len(rows)==49*50//2-3
file = root/'public/force-data.mjs'
src = file.read_text(encoding='utf8')
src = src[src.index('// Dormand'):]
header = f"""// Fully normalized tide-free EGM96, degrees and orders through 48.
// Source {url}
// Rebuild with python validation/build-gravity.py
export const HARMONICS = [
"""
file.write_bytes((header+'\n'.join(rows)+'\n];\n\n'+src).encode('utf8'))
print(len(rows),'coefficient pairs')
