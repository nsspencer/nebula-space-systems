"""Extract measured-epoch Sentinel-1A reference states from ESA precise orbit files.

Run from the project root with Python 3.10+ and curl on PATH. Use --2019 for
the additional low solar activity March 2019 arc. The downloaded
archives stay under .orbital-cache. The portable output records archive hashes.
No orbit interpolation, filtering of outliers, propagation or model fitting.
"""
import concurrent.futures
import datetime as dt
import hashlib
import json
import math
import re
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree as XML
import zipfile


ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache' / 'truth-sentinel'
YEAR = 2019 if '--2019' in sys.argv else 2024
OUTPUT = ROOT / 'validation' / 'inputs' / ('truth-sentinel.json' if YEAR == 2024 else 'truth-sentinel-2019.json')
BASE = f'https://step.esa.int/auxdata/orbits/Sentinel-1/POEORB/S1A/{YEAR}/03/'
INDEX = 'index.html' if YEAR == 2024 else 'index2019.html'
DAY = 86400
STEP = 900
UTC = dt.timezone.utc
START = int(dt.datetime(YEAR, 3, 2, 0, 0, 2, tzinfo=UTC).timestamp())
STOP = START + 30 * DAY


def retrieve(name):
    path = CACHE/name
    if not path.exists():
        url = BASE + ('' if name == INDEX else name)
        tmp = path.with_suffix(path.suffix+'.part')
        subprocess.run(['curl', '-fsSL', '--max-time', '90', '--retry', '3',
                        '--output', str(tmp), url], check=True)
        tmp.replace(path)
    return path


def utc(field):
    if not field.startswith('UTC='):
        raise ValueError('Non-UTC orbit timestamp')
    time = dt.datetime.fromisoformat(field[4:])
    if time.microsecond or time.tzinfo is not None:
        raise ValueError('Unexpected time precision or zone')
    return int(time.replace(tzinfo=UTC).timestamp())


def load(name, central_day, windows):
    path = retrieve(name)
    with zipfile.ZipFile(path) as archive:
        # Some historical ESA archives duplicate the EOF entry under an
        # extra directory. Read only the exact root name, never extract.
        entry = archive.getinfo(name[:-4])
        if entry.file_size > 12_000_000 or entry.filename != name[:-4]:
            raise ValueError(f'Unexpected content in {name}')
        tree = XML.fromstring(archive.read(entry))
    header = tree.find('Earth_Explorer_Header')
    fixed = header.find('Fixed_Header')
    for key, value in [('File_Name', name[:-8]), ('Mission', 'Sentinel-1A'),
                       ('File_Class', 'OPER'), ('File_Type', 'AUX_POEORB')]:
        if fixed.findtext(key) != value:
            raise ValueError(f'{name} failed {key}')
    if (header.findtext('Variable_Header/Ref_Frame') != 'EARTH_FIXED' or
            header.findtext('Variable_Header/Time_Reference') != 'UTC'):
        raise ValueError('Expected Earth-fixed UTC data')
    start = utc(fixed.findtext('Validity_Period/Validity_Start'))
    stop = utc(fixed.findtext('Validity_Period/Validity_Stop'))
    if not (start < central_day < central_day + DAY < stop < utc(fixed.findtext('Source/Creation_Date'))):
        raise ValueError(f'Unexpected validity period in {name}')
    states = tree.find('Data_Block/List_of_OSVs')
    if len(states) != int(states.get('count')) or len(states) != (stop-start)//10 + 1:
        raise ValueError(f'Bad OSV count in {name}')
    for index, state in enumerate(states):
        time = utc(state.findtext('UTC'))
        if time != start + 10*index:
            raise ValueError(f'Unexpected OSV time in {name}')
        # Select central midnight-to-midnight portions, dropping overlapping
        # margins. All OSV times in this product end in 2 modulo 10 s.
        if not (central_day <= time < central_day + DAY or time == STOP == central_day + DAY):
            continue
        quality = state.findtext('Quality')
        if quality == 'DEGRADED-MANOEUVRE':
            if windows and windows[-1][1] + 10000 == time * 1000:
                windows[-1][1] = time * 1000
            else:
                windows.append([time * 1000, time * 1000])
        elif quality != 'NOMINAL':
            raise ValueError(f'Unsupported quality flag at {time}')
        if (time-START) % STEP != 0:
            continue
        pv = []
        for key in ('X','Y','Z','VX','VY','VZ'):
            value = state.find(key)
            if value.get('unit') != ('m/s' if key.startswith('V') else 'm'):
                raise ValueError(f'Unexpected units in {name}')
            pv.append(float(value.text))
        if not 6.9e6 < math.hypot(*pv[:3]) < 7.2e6 or not 6800 < math.hypot(*pv[3:]) < 8300:
            raise ValueError(f'Unexpected Sentinel-1A state at {time}')
        yield [time*1000, *pv]


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    index = retrieve(INDEX).read_text()
    names = re.findall(r'href="(S1A_OPER_AUX_POEORB_OPOD_\d{8}T\d{6}_V\d{6}\d\dT225942_\d{8}T005942\.EOF\.zip)"', index)
    selected = []
    for day in range(1,31):
        name, = [n for n in names if f'_V{YEAR}03{day:02d}T' in n]
        selected.append(name)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(retrieve, selected))
    rows, files, windows = [], [], []
    for i, name in enumerate(selected):
        raw = retrieve(name).read_bytes()
        files.append({'url': BASE+name, 'sha256': hashlib.sha256(raw).hexdigest()})
        rows.extend(load(name, START+i*DAY, windows))
    if [r[0] for r in rows] != list(range(START*1000,STOP*1000+1,STEP*1000)):
        raise ValueError('Unexpected time interval or sample count')
    data = {'source':'ESA Sentinel-1A AUX_POEORB · OPOD precise orbit ephemerides',
            'frame':'EARTH_FIXED', 'time':'UTC', 'stepSeconds':STEP,
            'columns':['unixUtcMs','xM','yM','zM','vxMps','vyMps','vzMps'],
            'maneuverWindowsMs':windows,
            'quality':'NOMINAL except within inclusive DEGRADED-MANOEUVRE windows derived from every 10 s OSV',
            'files':files, 'objects':{'S1A': rows}}
    if OUTPUT.exists() and json.loads(OUTPUT.read_text(encoding='utf8')) != data:
        raise ValueError('ESA reference differs from the pinned extract. Check source hashes.')
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',',':'))+'\n', encoding='utf8')
    print(len(files), 'precise orbits,',len(rows),'samples, first',rows[0], 'last',rows[-1])
    for interval in windows:
        print('DEGRADED-MANOEUVRE',*[dt.datetime.fromtimestamp(t/1000,UTC).isoformat() for t in interval])


if __name__ == '__main__':
    main()
