"""Package reviewed outputs and supporting data. No mission calculation is performed here."""
from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
from hashlib import sha256
import json
import sys

root=Path(__file__).resolve().parents[1]
output=root/'output'
year=output/'Meridian-Year'
folders={'annual','reserved','array-design','array-year','array-small','validation','validate-small','validate-array','validate-design',
         'validate-reserved','outlook','review','short','checkpoint','inspect','trade','screen','array-trade','array-verify','weather',
         'lan','lan-small','planning-check','shared-check','reliability','confirm','confirm-small'}
allow={'.md','.mjs','.json','.js','.html','.py','.png','.csv','.txt'}
skip={'start.json','progress.txt','error.png','meridian-year-trial.json','meridian-year-long.json'}
for key,run in [('annual','validation'),('reserved','validate-reserved'),('array-year','validate-array'),('array-design','validate-design'),('array-small','validate-small')]:
    for name in ['products.json','transfers.json','flight.json','scenario.json']:
        assert (year/key/name).is_file()
    projection=json.loads((year/run/'life.json').read_text(encoding='utf8'))
    digest=json.loads((year/'audit.json').read_text(encoding='utf8'))[key]
    assert digest['verified'] and projection['source']['metricSha256']==digest['metricSha256']
for name in ['Meridian-Year.html','report.png','README.md','annual-comparison.csv','outlook/life.json','review/months.json','lan/investigate.png']:
    assert (year/name).is_file(),name
files=[path for path in year.rglob('*') if path.parent==year or path.relative_to(year).parts[0] in folders]
files.extend((output/'Meridian-Orbit').glob('*'))
files.extend(root.glob('ENGINEERING-*.md'))
files.extend((root/'validation').glob('meridian-year*'))
files.extend((root/'validation').glob('meridian-campaign*'))
files.append(root/'validation/meridian-independent.browser.mjs')
files.extend((root/'public').glob('engineering-*.mjs'))
files.extend((root/'tests').glob('engineering*.test.mjs'))
files.extend([root/'public/meridian-examples.mjs',root/'public/engineering.mjs',root/'tests/engineering.browser.mjs',
              output/'Meridian-Month/chosen-scenario.json'])
target=output/('Meridian-Year'+('' if len(sys.argv)<2 else '-'+str(int(sys.argv[1])))+'.zip')
hashes=[]
with ZipFile(target,'x',compression=ZIP_DEFLATED,compresslevel=5) as z:
    for path in sorted(set(files)):
        if path.name in skip or path.suffix not in allow or not path.is_file():continue
        name=path.relative_to(root).as_posix()
        content=path.read_bytes()
        hashes.append(sha256(content).hexdigest()+'  '+name)
        z.writestr(name,content)
    z.writestr('SHA256SUMS.txt','\n'.join(hashes)+'\n')
    z.writestr('START-HERE.txt','Open output/Meridian-Year/Meridian-Year.html in a browser. The charts work offline.\r\nSee ENGINEERING-YEAR.md for Studio instructions and output/Meridian-Year/README.md for assumptions.\r\nThe code files document this study. Running new scenarios requires the full Nebula Space Systems installation.\r\n')
with ZipFile(target,'r') as z:
    assert z.testzip() is None
    print(target,len(z.namelist()),target.stat().st_size,sha256(target.read_bytes()).hexdigest())
