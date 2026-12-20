"""Read actual Studio GUI downloads without importing any Studio software."""
import json,sys,os,tarfile,datetime
from pathlib import Path
from math import dist
files,attitude,bench=map(Path,sys.argv[1:])
sys.path.insert(0,'.orbital-cache/exchange-test')
import sigmf,numpy as np
from importlib.metadata import version
archive=next(bench.glob('*.sigmf'))
with tarfile.open(archive) as a:
    raw=json.load(a.extractfile(archive.stem+'.sigmf-meta'))
    sigmf.validate.validate(raw)
reader=sigmf.fromarchive(archive)
reader.validate()
z=reader.read_samples()
reference=json.loads((bench/'iq.json').read_text(encoding='utf8'))
expected=np.array([complex(r['i'],r['q']) for r in reference['rows']],np.complex64)
assert np.array_equal(z,expected)
desc=raw['global']['core:description']
run=reference['metadata']['run']
assert run['revision'] in desc and run['settings']['inputSha256'] in desc
epoch=run['settings']['epoch']+9010*1000
dt=datetime.datetime.fromtimestamp(epoch/1000,datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
assert raw['captures'][0]['core:datetime']==dt
for i,row in enumerate(reference['rows']):
    assert abs(row['tUs']-1e6*i/raw['global']['core:sample_rate'])<1e-9
result={'sigmfPython':version('sigmf'),'sigmfSamples':len(z),'cf32Mismatch':0,'captureUTC':dt}
sys.path.insert(0,'.orbital-cache/orekit')
if os.name=='nt' and not os.getenv('JAVA_HOME'):
    os.environ['JAVA_HOME']=str(next(Path(os.environ['ProgramFiles']).glob('Java/jdk-*/bin/server/jvm.dll')).parents[2])
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
setup_orekit_data('.orbital-cache/orekit-data.zip',False)
from org.orekit.files.ccsds.ndm import ParserBuilder
from org.orekit.data import DataSource
from java.io import File
from org.hipparchus.geometry.euclidean.threed import Vector3D
def read(path,att=False):
    parser=ParserBuilder().buildAemParser() if att else ParserBuilder().buildOemParser()
    return parser.parseMessage(DataSource(File(str(path)))).getSegments().get(0)
a=read(attitude/'arc.aem',True).getAngularCoordinates()
assert a.size()==2 and a.get(1).getDate().durationFrom(a.get(0).getDate())==5
errors=[dist(r.getRotation().applyInverseTo(Vector3D.PLUS_I).toArray(),axis)
        for r,axis in zip(a,[[1,0,0],[0,1,0]])]
assert max(errors)<1e-12
g,t,f=[read(files/x) for x in ('first.oem','teme.oem','fixed.oem')]
assert g.getCoordinates().size()==t.getCoordinates().size()==f.getCoordinates().size()==11
assert t.getStop().durationFrom(t.getStart())==601
result.update(orekit=version('orekit_jpype'),bodyXMaxVectorError=max(errors),samples=11,elapsedSISeconds=601)
for other,frame in [(g,'GCRF'),(f,'ITRF_missing_EOP'),(read(files/'pinned.oem'),'ITRF_matched_EOP')]:
    delta=[]
    for x,y in zip(t.getCoordinates(),other.getCoordinates()):
        when=x.getDate()
        assert y.getDate().durationFrom(when)==0
        truth=t.getFrame().getTransformTo(other.getFrame(),when).transformPVCoordinates(x)
        delta.append([dist(truth.getPosition().toArray(),y.getPosition().toArray()),
                      dist(truth.getVelocity().toArray(),y.getVelocity().toArray())])
    result[frame]={'maxPositionM':max(d[0] for d in delta),'maxVelocityMps':max(d[1] for d in delta)}
print(json.dumps(result,indent=2))
(files/'independent.json').write_text(json.dumps(result,indent=2)+'\n')
assert result['GCRF']['maxPositionM']<2 and result['GCRF']['maxVelocityMps']<.005
assert result['ITRF_matched_EOP']['maxPositionM']<2 and result['ITRF_matched_EOP']['maxVelocityMps']<.005
