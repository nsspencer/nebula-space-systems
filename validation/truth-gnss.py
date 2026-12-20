"""Download and check ESA's final multi-GNSS SP3 orbit solutions in March 2024."""
import gzip
import hashlib
import json
import math
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
CACHE = BASE / '.orbital-cache' / 'truth-gnss'
OUTPUT = BASE / 'validation' / 'inputs' / 'truth-gnss.json'
PRODUCT = 'https://navigation-office.esa.int/products/gnss-products/'
START = datetime(2024, 3, 9, tzinfo=timezone.utc)
STOP = datetime(2024, 4, 2, tzinfo=timezone.utc)
# Dates in SP3 epoch records below are GPS calendar readings. UTC = GPS - 18 s
# for the entire 2024 campaign, with no intervening leap seconds.
GPS_MINUS_UTC = 18
GPS_EPOCH = datetime(1980, 1, 6, tzinfo=timezone.utc)
DAYS = [START + timedelta(days=i) for i in range((STOP-START).days)]
PRNS = ('G03','G08','G09','E02','E04','E05','C38','C39','C40')


def fetch(day):
    week = (day-GPS_EPOCH).days//7
    name = day.strftime('ESA0MGNFIN_%Y%j0000_01D_05M_ORB.SP3.gz')
    url = f'{PRODUCT}{week}/{name}'
    path = CACHE / name
    if not path.exists():
        for i in range(3):
            try:
                with urllib.request.urlopen(url, timeout=60) as handle:
                    payload = handle.read()
                if not gzip.decompress(payload).startswith(b'#dP'):
                    raise ValueError(f'{name}: invalid SP3 product')
                path.write_bytes(payload)
                print('Cached', name, flush=True)
                break
            except (OSError, EOFError):
                if i == 2:
                    raise
                time.sleep(3*(i+1))
    return path, url


def download():
    CACHE.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        return list(pool.map(fetch, DAYS))


def parse(day, compressed):
    """Require final, non-predicted positions at the file's declared GPST epochs."""
    lines = gzip.decompress(compressed).decode('ascii').splitlines()
    header = lines[0].split()
    week = (day-GPS_EPOCH).days//7
    seconds = (day-GPS_EPOCH).days % 7 * 86400
    sampling = lines[1].split()
    if (header[0] != '#dP2024' or header[6:9] != ['289','ORBIT','ITRF'] or header[-1] != 'ESOC'
            or next(x.split()[3] for x in lines if x.startswith('%c')) != 'GPS'
            or int(sampling[1]) != week or float(sampling[2]) != seconds
            or float(sampling[3]) != 300 or lines[-1].strip() != 'EOF'):
        raise ValueError(f'Unexpected ESA SP3 header/trailer on {day}')
    out = {prn:[] for prn in PRNS}
    count = 0
    for line in lines:
        if line.startswith('*'):
            *ymdhm, s = line[1:].split()
            epoch = datetime(*map(int,ymdhm),tzinfo=timezone.utc)
            if float(s) != 0 or epoch != day + timedelta(minutes=count*5):
                raise ValueError(f'Wrong GPST epoch {line}')
            stamp = (int(epoch.timestamp()) - GPS_MINUS_UTC)*1000
            count += 1
        if not line.startswith('P') or line[1:4] not in out:
            continue
        prn = line[1:4]
        # SP3-d P records store km to six decimals. Reject event or
        # prediction flags on clock or orbit (SP3 columns 75–76, 79–80).
        xyz = [round(float(line[i:i+14])*1000,3) for i in (4,18,32)]
        if (line[74:].strip() or not 24e6 < math.hypot(*xyz) < 44e6
                or len(out[prn]) != count-1):
            raise ValueError(f'Invalid, missing, flagged or duplicate sample for {prn} on {epoch}')
        out[prn].append([stamp,*xyz])
    if count != 289 or any(len(rows)!=289 for rows in out.values()):
        raise ValueError(f'Incomplete product {day}')
    return out


def extract():
    objects = {prn:[] for prn in PRNS}
    overlap = {prn:0 for prn in PRNS}
    files = []
    for day,(path,url) in zip(DAYS,download(),strict=True):
        payload = path.read_bytes()
        files.append({'url':url,'sha256':hashlib.sha256(payload).hexdigest()})
        for prn,rows in parse(day,payload).items():
            current = objects[prn]
            if current:
                # Daily final solutions share one midnight sample.
                # Keep the opening value from the new day's solution.
                previous = current.pop()
                if previous[0]!=rows[0][0]:
                    raise ValueError('File overlap is inconsistent')
                overlap[prn] = max(overlap[prn],math.dist(previous[1:],rows[0][1:]))
            current.extend(rows)
    for prn,rows in objects.items():
        if len(rows) != len(DAYS)*288+1 or any(y[0]-x[0]!=300000 for x,y in zip(rows,rows[1:])):
            raise ValueError(f'Gap in {prn}')
    return {
        'source':'ESA Navigation Support Office / ESOC ESA0MGNFIN final multi-GNSS orbits',
        'product':'ESA0MGNFIN', 'frame':'ITRF', 'cadenceSeconds':300,
        'columns':['unixUtcMs','xM','yM','zM'], 'timeSystem':'GPS',
        'gpsMinusUtcSeconds':GPS_MINUS_UTC, 'files':files,
        'maxMidnightDisagreementM':{k:round(v,5) for k,v in overlap.items()},
        'objects':objects
    }


if __name__ == '__main__':
    result = extract()
    OUTPUT.write_text(json.dumps(result,allow_nan=False,separators=(',',':'))+'\n',encoding='utf8')
    print(result['source'],len(result['files']),'days,',len(result['objects'][PRNS[0]]),'samples per PRN')
    print('Peak midnight overlap discrepancy in metres',result['maxMidnightDisagreementM'])
