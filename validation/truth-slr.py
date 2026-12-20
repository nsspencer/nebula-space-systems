"""Archive ESA satellite laser ranging analysis-center retrospective precision orbits in SI."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from math import dist, hypot
from pathlib import Path
from subprocess import run
import gzip
import json
import os

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache/truth-science'
OUT = ROOT / 'validation/inputs/truth-slr.json'
BASE = 'https://navigation-office.esa.int/products/slr-products'
START = datetime(2024,3,1,tzinfo=timezone.utc)
DAY = timedelta(days=1)
NAMES = ['LAGEOS1','LAGEOS2','ETALON1','ETALON2']


def fetch(item):
    craft, end_day = item
    name = f'esa.orb.{craft.lower()}.{end_day:%y%m%d}.v90.sp3.gz'
    url = f'{BASE}/{name}'
    file = CACHE/name
    if not file.exists():
        part = file.with_suffix('.part')
        run(['curl.exe' if os.name=='nt' else 'curl', '-fsSL','--max-time','60','--retry','3',
             '--retry-all-errors',url,'-o',str(part)],check=True)
        gzip.decompress(part.read_bytes())
        part.replace(file)
    lines = gzip.decompress(file.read_bytes()).decode('ascii').splitlines()
    step=120 if craft.startswith('LAGEOS') else 900
    count=604800//step+1
    assert lines[0].startswith('#cV') and lines[0][32:].split()==[str(count),'SLR','ITR20','EST','ESA']
    assert float(lines[1].split()[3]) == step
    assert 'UTC' in next(row for row in lines if row.startswith('%c'))
    tag = lines[2][9:12]
    assert tag=='L'+str(51+NAMES.index(craft))
    rows = []
    i = next(i for i,row in enumerate(lines) if row.startswith('*'))
    for j in range(count):
        t,p,v = lines[i:i+3]
        i += 3
        assert p[:4]=='P'+tag and v[:4]=='V'+tag
        assert p[78:80].strip()==''  # reject predictions and maneuver flags
        stamp = datetime.strptime(t.strip(),'* %Y %m %d %H %M %S.00000000').replace(tzinfo=timezone.utc)
        assert stamp == end_day - 6*DAY + timedelta(seconds=j*step)
        xyz = [round(1000*float(p[k:k+14]),3) for k in (4,18,32)]
        vel = [round(.1*float(v[k:k+14]),7) for k in (4,18,32)]
        r = hypot(*xyz)
        assert 11500000 < r < 13000000 if craft.startswith('LAGEOS') else 24500000 < r < 27000000
        assert 1200 < hypot(*vel) < 7200
        rows.append([round(stamp.timestamp()*1000),*xyz,*vel])
    assert lines[i].strip() == 'EOF'
    print(craft,end_day.date(),tag,flush=True)
    # Independent 8th-order derivative checks velocity scale and rotating basis.
    errors=[]
    for j in range(4,count-4):
        v = [sum(w*(rows[j+k][a]-rows[j-k][a])
                 for k,w in enumerate((0,672,-168,32,-3)))/(840*step) for a in (1,2,3)]
        errors.append(dist(v,rows[j][4:]))
    assert max(errors)<.002, (name,max(errors))
    return craft,dict(url=url,sha256=sha256(file.read_bytes()).hexdigest(),
                      maxDerivativeResidualMps=max(errors)),rows[::1800//step]


def main():
    CACHE.mkdir(parents=True,exist_ok=True)
    data = dict(source='ESA ESOC SLR weekly SP3c retrospective precise orbits, version 90',
                frame='ITR20 (ITRF), Earth-fixed', units='UTC ms, m, m/s',
                cadenceSeconds=1800,files=[],objects={k:[] for k in NAMES},boundaries={k:[] for k in NAMES})
    with ThreadPoolExecutor(max_workers=4) as pool:
        for craft,src,rows in pool.map(fetch,[(c,START+(1+7*i)*DAY) for c in NAMES for i in range(6)]):
            data['files'].append(src)
            buf=data['objects'][craft]
            if buf:
                # Retain only the next week's estimate for the duplicate midnight.
                old=buf.pop()
                new=rows[0]
                assert old[0]==new[0]
                jump=dist(old[1:4],new[1:4])
                assert jump<10
                data['boundaries'][craft].append(dict(utcMs=old[0],positionJumpM=jump,
                                                   velocityJumpMps=dist(old[4:],new[4:])))
            buf.extend(rows)
    for name,series in data['objects'].items():
        rows=[row for row in series if START.timestamp()*1000<=row[0]<(START+31*DAY).timestamp()*1000]
        data['objects'][name]=rows
        assert len(rows)==1488 and all(b[0]-a[0]==1800000 for a,b in zip(rows,rows[1:]))
        print(name,len(rows),rows[0],rows[-1])
    if OUT.exists():
        previous=json.loads(OUT.read_text())['files']
        digests=lambda files: [(entry['url'],entry['sha256']) for entry in files]
        assert digests(data['files'])==digests(previous), 'ESA products changed. Review the hashes.'
    OUT.write_text(json.dumps(data,separators=(',',':'),allow_nan=False)+'\n',encoding='ascii')


if __name__=='__main__':
    main()
