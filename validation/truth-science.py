"""Extract ESA Swarm precise, reduced-dynamic, center-of-mass orbits at 15 min GPS epochs."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from math import dist, hypot
from pathlib import Path
from subprocess import run
from xml.etree.ElementTree import fromstring
from zipfile import ZipFile
import json
import os

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache/truth-science'
OUT = ROOT / 'validation/inputs/truth-science.json'
BASE = 'https://swarm-diss.eo.esa.int/?do=download&file=swarm/Level2daily/Latest_baselines/POD/RD'
# GPS was 18 s ahead of UTC throughout March 2024. Verify against each XML header.
GPS_OFFSET = timedelta(seconds=18)
START = datetime(2024,3,1,tzinfo=timezone.utc)
DAY = timedelta(days=1)


def fetch(item):
    craft, day = item
    utc = day-GPS_OFFSET
    name = f'SW_OPER_SP3{craft}COM_2__{utc:%Y%m%dT%H%M%S}_{utc+DAY:%Y%m%dT%H%M%S}_0203'
    url = f'{BASE}/Sat_{craft}/{name}.ZIP'
    file = CACHE/(name+'.ZIP')
    if not file.exists():
        part = file.with_suffix('.part')
        run(['curl.exe' if os.name=='nt' else 'curl', '-fsSL','--max-time','50','--retry','3',
             '--retry-all-errors',url,'-o',str(part)],check=True)
        with ZipFile(part) as z:
            assert z.testzip() is None
        part.replace(file)
    with ZipFile(file) as z:
        meta = fromstring(z.read(name+'.HDR'))
        assert meta.findtext('.//Validity_Start') == utc.strftime('UTC=%Y-%m-%dT%H:%M:%S')
        assert meta.findtext('.//Validity_Stop') == (utc+DAY).strftime('UTC=%Y-%m-%dT%H:%M:%S')
        assert meta.findtext('.//Product_Err') == '0'
        assert 'ITRF' in meta.findtext('.//File_Description')
        assert meta.findtext('.//File_Type') == 'SP3'+craft+'COM_2_'
        lines = z.read(name+'.sp3').decode('ascii').splitlines()
    assert lines[0].startswith('#dV') and 'IGS20 FIT' in lines[0] and '8640' in lines[0]
    assert 'GPS' in next(row for row in lines if row.startswith('%c'))
    tag = lines[2][9:12]
    assert tag == {'A':'L47','B':'L48'}[craft]
    rows = []
    spot = []
    i = next(i for i,row in enumerate(lines) if row.startswith('*'))
    for j in range(8640):
        t,p,v = lines[i:i+3]
        i += 3
        assert p[:4]=='P'+tag and v[:4]=='V'+tag
        assert p[78:80].strip() == ''  # reject any maneuver or prediction flags if furnished
        if j%90 and not 4498<=j<=4502:
            continue
        stamp = datetime.strptime(t.strip(),'*  %Y %m %d %H %M %S.00000000').replace(tzinfo=timezone.utc)
        assert stamp == day + timedelta(seconds=j*10)
        # The velocity record often has NO space between satellite ID and x.
        xyz = [round(1000*float(p[k:k+14]),4) for k in (4,18,32)]
        vel = [round(.1*float(v[k:k+14]),8) for k in (4,18,32)]
        assert 6600000 < hypot(*xyz) < 7100000 and 7100 < hypot(*vel) < 8200
        if 4498<=j<=4502:
            spot.append((xyz,vel))
        if not j%90:
            rows.append([round((stamp-GPS_OFFSET).timestamp()*1000),*xyz,*vel])
    assert lines[i].strip() == 'EOF'
    # Verify the SP3 velocity is d(ECEF position)/dt in the stated units.
    derivative = [(spot[0][0][k]-8*spot[1][0][k]+8*spot[3][0][k]-spot[4][0][k])/120
                  for k in range(3)]
    assert dist(derivative,spot[2][1]) < .001
    print(craft,day.date(),tag,flush=True)
    return craft,dict(url=url,sha256=sha256(file.read_bytes()).hexdigest()),rows


def main():
    CACHE.mkdir(parents=True,exist_ok=True)
    data = dict(source='ESA Swarm / TU Delft SP3xCOM_2_ reduced-dynamic precise orbits, baseline 0203',
                frame='IGS20 (ITRF), Earth-fixed center of mass', units='UTC ms, m, m/s',
                cadenceSeconds=900,files=[],objects={'SWA':[],'SWB':[]})
    with ThreadPoolExecutor(max_workers=4) as pool:
        for craft,src,rows in pool.map(fetch,[(c,START+i*DAY) for c in 'AB' for i in range(31)]):
            data['files'].append(src)
            data['objects']['SW'+craft].extend(rows)
    for name,rows in data['objects'].items():
        assert len(rows)==2976 and all(b[0]-a[0]==900000 for a,b in zip(rows,rows[1:]))
        print(name,len(rows),rows[0],rows[-1])
    if OUT.exists():
        assert data['files']==json.loads(OUT.read_text())['files'], 'ESA products changed. Review the hashes.'
    OUT.write_text(json.dumps(data,separators=(',',':'),allow_nan=False)+'\n',encoding='ascii')


if __name__ == '__main__':
    main()
