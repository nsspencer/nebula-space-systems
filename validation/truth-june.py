"""Independent June 10 holdout. Use the same ESA product parsers as March."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
OUT = HERE/'inputs/truth-june.json'
DAY = timedelta(days=1)
START = datetime(2024,6,9,tzinfo=timezone.utc)
DAYS = [START+i*DAY for i in range(9)]


def module(source):
    spec = importlib.util.spec_from_file_location(source,HERE/('truth-'+source+'.py'))
    impl = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(impl)
    impl.CACHE.mkdir(parents=True,exist_ok=True)
    return impl


def data():
    g = module('gnss')
    g.DAYS = DAYS
    # C38 is absent from all 289 epochs on June 14. Exclude the incomplete
    # series before scoring. Do not interpolate an orbit through that gap.
    g.PRNS = tuple(p for p in g.PRNS if p!='C38')
    products = {'gnss':g.extract()}
    for source in ['slr','science']:
        s = module(source)
        names = s.NAMES if source=='slr' else ['A','B']
        days = [DAYS[6], DAYS[6]+7*DAY] if source=='slr' else DAYS
        files, objects = [], {}
        with ThreadPoolExecutor(max_workers=3) as pool:
            for name,meta,rows in pool.map(s.fetch,[(n,d) for n in names for d in days]):
                files.append(meta)
                arr = objects.setdefault('SW'+name if source=='science' else name,[])
                if arr and source=='slr':
                    prev = arr.pop()
                    assert prev[0]==rows[0][0] and s.dist(prev[1:4],rows[0][1:4])<10
                arr.extend(rows)
        products[source] = dict(files=files,objects=objects)
    s = module('sentinel')
    s.INDEX = 'index-202406.html'
    s.BASE = s.BASE.replace('/2024/03/','/2024/06/')
    s.START = int(START.timestamp())+2
    s.STOP = s.START+len(DAYS)*s.DAY
    listing = s.retrieve(s.INDEX).read_text()
    selected, windows, rows, files = [], [], [], []
    for d in DAYS:
        code=(d-DAY).strftime('%Y%m%d')
        name, = re.findall(r'href="(S1A_OPER_AUX_POEORB_OPOD_\d{8}T\d{6}_V'+code+r'T225942_\d{8}T005942\.EOF\.zip)"',listing)
        selected.append(name)
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(s.retrieve,selected))
    for i,name in enumerate(selected):
        rows.extend(s.load(name,s.START+i*s.DAY,windows))
        files.append(dict(url=s.BASE+name,sha256=sha256(s.retrieve(name).read_bytes()).hexdigest()))
    products['sentinel']=dict(files=files,objects=dict(S1A=rows),maneuverWindowsMs=windows)
    for source,product in products.items():
        step = dict(sentinel=900,slr=1800,science=900,gnss=300)[source]
        for rows in product['objects'].values():
            assert all(b[0]-a[0]==step*1000 for a,b in zip(rows,rows[1:]))
    return products


if __name__=='__main__':
    products = data()
    if OUT.exists():
        previous = json.loads(OUT.read_text())
        for k,v in products.items():
            assert [r['sha256'] for r in v['files']]==[r['sha256'] for r in previous[k]['files']]
    OUT.write_text(json.dumps(products,separators=(',',':'),allow_nan=False)+'\n')
    print('Pinned',sum(len(v['objects']) for v in products.values()),'spacecraft')
