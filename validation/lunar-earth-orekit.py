"""Additional Earth occultation holdout with a spherical Earth and the original force model."""
from pathlib import Path
from hashlib import sha256
from importlib.util import spec_from_file_location, module_from_spec
from math import radians, degrees
from functools import lru_cache
import json, os, sys
here=Path(__file__).resolve().parent
if sys.platform=="win32" and not os.getenv("JAVA_HOME"):
    vm=next(Path(os.getenv("ProgramFiles")).glob("Java/jdk-*/bin/server/jvm.dll"),None)
    if vm:
        os.environ["JAVA_HOME"]=str(vm.parents[2])
os.environ.setdefault("JAVA_TOOL_OPTIONS","-Xmx768m -XX:ActiveProcessorCount=2")
spec=spec_from_file_location("support",here/"advanced-orekit.py")
o=module_from_spec(spec)
spec.loader.exec_module(o)
from org.orekit.propagation.analytical import KeplerianPropagator
from org.hipparchus.geometry.euclidean.threed import Vector3D
from org.orekit.utils import OccultationEngine, AbsolutePVCoordinates

p=json.loads((here/'inputs/lunar-policy.json').read_text())
policy=here/'inputs/lunar-earth-policy.json'
case=json.loads(policy.read_text())
begin=o.AbsoluteDate(case['epoch'],o.UTC)
gcrf=o.FramesFactory.getGCRF()
earth=o.OneAxisEllipsoid(p['earthRadiusKm']*1000.,0.,gcrf)
c=p['orbit']
moon=KeplerianPropagator(o.KeplerianOrbit(c['axisKm']*1000.,float(c['eccentricity']),
    *[radians(c[k]) for k in ['inclinationDeg','periDeg','nodeDeg','meanDeg']],
    o.PositionAngleType.MEAN,gcrf,begin,p['lunarMuKm3s2']*1e9))
shadow=OccultationEngine(o.SUN,p['sunRadiusKm']*1000.,earth)
@lru_cache(maxsize=16384)
def margins(s):
    date=begin.shiftedBy(float(s))
    r=moon.getPosition(date,gcrf).add(o.MOON.getPosition(date,gcrf))
    pv=AbsolutePVCoordinates(gcrf,date,r,Vector3D.ZERO,Vector3D.ZERO)
    a=shadow.angles(o.SpacecraftState(pv))
    return [degrees(a.getSeparation()-a.getLimbRadius()+sign*a.getOccultedApparentRadius()) for sign in [-1,1]]
end=3600*case['hours']
def contacts(i):
    step=p['searchSeconds']
    result=[]
    for s in range(step,end+1,step):
        a,b=s-step,s
        now=margins(b)[i]<=0
        if (margins(a)[i]<=0)==now:continue
        while b-a>0.0001:
            mid=(a+b)/2
            if (margins(mid)[i]<=0)==now:b=mid
            else:a=mid
        result.append([b,now])
    return result
data=dict(policy=sha256(policy.read_bytes()).hexdigest(),generator=sha256(Path(__file__).read_bytes()).hexdigest(),
    events=dict(earthShadow=contacts(0),earthUmbra=contacts(1)),
    samples=[margins(s) for s in range(0,end+1,p['stepSeconds'])])
path=Path(sys.argv[1]) if len(sys.argv)>1 else here/'inputs/lunar-earth-reference.json'
path.write_text(json.dumps(data,separators=(',',':'))+'\n',encoding='utf-8')
print(path,data['events'])
