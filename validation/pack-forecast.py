"""Check the exported tables independently and package the standalone report."""
import csv
import hashlib
import json
import math
from pathlib import Path
from statistics import median
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]/'output/Orbit-forecast'
refs = root/'References'


def rows(name):
    with (root/(name+'.csv')).open(encoding='utf-8', newline='') as handle:
        return list(csv.DictReader(handle))


def verify():
    for name in ('forecast-results','forecast-june'):
        header = json.loads((refs/(name+'.json')).read_bytes())
        for key,digest in header['sha256'].items():
            assert hashlib.sha256((refs/(key+'.json')).read_bytes()).hexdigest()==digest
    hourly, endpoints, summaries = map(rows, ('Hourly','Checkpoints','Summary'))
    assert len(endpoints)==198 and len(hourly)==11154 and len(summaries)==26
    assert endpoints==[r for r in hourly if int(r['hours']) in (24,72,168)]
    assert len({(r['id'],r['epoch'],r['hours']) for r in hourly})==len(hourly)
    models = ('previous','current','fit','hindsight')
    for row in hourly:
        for model in models:
            if not row[model+'NormM']:
                continue
            v = [float(row[model+label+'M']) for label in ('Radial','Along','Normal')]
            assert abs(math.hypot(*v)-float(row[model+'NormM'])) < .00015
    for s in summaries:
        subset = [r for r in endpoints if r['group']==s['group'] and s['period'] in ('All',r['period'])]
        assert len(subset)==int(s['starts'])*3
        for d in (1,3,7):
            for model in models:
                values = [r[model+'NormM'] for r in subset if int(r['hours'])==d*24]
                for label,stat in [('Median',median),('Worst',max)]:
                    actual = s[model+label+'D'+str(d)+'m']
                    if all(values):
                        assert abs(float(actual)-stat(map(float,values)))<.00011
                    else:
                        assert actual==''
    assert len(list((root/'Scenarios').glob('*.json')))==113
    print('Verified',len(hourly),'hourly comparisons,',len(endpoints),'checkpoints and',len(summaries),'summary rows.')


if __name__=='__main__':
    verify()
    dest = root.with_suffix('.zip')
    files = [root/name for name in ['Validation.html','Readme.md','Summary.csv','Hourly.csv','Checkpoints.csv']]
    for folder in ('Scenarios','References'):
        files.extend(sorted((root/folder).glob('*.json')))
    with ZipFile(dest,'w',ZIP_DEFLATED) as bundle:
        for path in files:
            bundle.write(path,path.relative_to(root))
    with ZipFile(dest) as bundle:
        assert bundle.testzip() is None and len(bundle.namelist())==130
    print(dest,dest.stat().st_size,'bytes')
