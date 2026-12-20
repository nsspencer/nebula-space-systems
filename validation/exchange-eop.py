import sys,os
from pathlib import Path
p=Path('.orbital-cache')
sys.path.insert(0,str(p/'orekit'))
if os.name=='nt' and not os.environ.get('JAVA_HOME'): os.environ['JAVA_HOME']=str(next(Path(os.environ['ProgramFiles']).glob('Java/jdk-*/bin/server/jvm.dll')).parents[2])
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
setup_orekit_data(str(p/'orekit-data.zip'),False)
import json
from org.orekit.time import AbsoluteDate,TimeScalesFactory
from org.orekit.utils import IERSConventions,Constants
from org.orekit.frames import FramesFactory
from datetime import datetime,timezone
eop=FramesFactory.getEOPHistory(IERSConventions.IERS_2010,True)
eq=FramesFactory.getEOPHistory(IERSConventions.IERS_1996,True)
records=[]
for d in ['2016-12-29','2016-12-30','2016-12-31','2017-01-01','2017-01-02','2017-01-03']:
    date=AbsoluteDate(d+'T00:00:00',TimeScalesFactory.getUTC())
    epoch=int(datetime.fromisoformat(d).replace(tzinfo=timezone.utc).timestamp()*1000)
    pole=eop.getPoleCorrection(date)
    cip=eop.getNonRotatinOriginNutationCorrection(date)
    nut=eq.getEquinoxNutationCorrection(date)
    a=Constants.ARC_SECONDS_TO_RADIANS
    records.append([epoch,eop.getUT1MinusUTC(date),pole.getXp()/a,pole.getYp()/a,'OBS',nut[0]/a,nut[1]/a,cip[0]/a,cip[1]/a])
print(records[2:4])
Path('validation/inputs/exchange-eop.json').write_text(json.dumps(records,indent=2)+'\n')
