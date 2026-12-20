"""Prepare public station data and independent geometric comparisons.

This is an offline test-fixture generator. The estimator runs in the app.
Inputs and frozen thresholds are documented in TRACKING-LAGEOS.md.
"""
import json
import os
import re
import sys
from datetime import datetime,timedelta,timezone
from hashlib import sha256
from importlib.util import spec_from_file_location,module_from_spec
from importlib.metadata import version
from math import radians,degrees
from pathlib import Path
import numpy as np
from scipy.interpolate import BarycentricInterpolator

HERE=Path(__file__).resolve().parent
CACHE=HERE.parent/'.orbital-cache'/'orekit-civil'
if sys.platform=='win32' and not os.getenv('JAVA_HOME'):
    os.environ['JAVA_HOME']=str(next(Path(os.environ['ProgramFiles']).glob('Java/jdk-*/bin/server/jvm.dll')).parents[2])
mod=spec_from_file_location('support',HERE/'advanced-orekit.py')
o=module_from_spec(mod)
mod.loader.exec_module(o)
from org.orekit.frames import TopocentricFrame
from org.orekit.utils import PVCoordinates
from org.hipparchus.geometry.euclidean.threed import Vector3D
from org.orekit.models.earth.troposphere import MendesPavlisModel
from org.orekit.models.earth.weather import PressureTemperatureHumidity, ConstantPressureTemperatureHumidityProvider
from org.orekit.models.earth.weather.water import CIPM2007
from org.orekit.utils.units import Unit

files={}
def source(name):
    data=(CACHE/name).read_bytes()
    files[name]=sha256(data).hexdigest()
    return data.decode('utf-8').splitlines()

epoch=datetime(2016,2,13,tzinfo=timezone.utc)
ms=int(epoch.timestamp()*1000)
utc=lambda t:(epoch+timedelta(seconds=t)).isoformat(timespec='milliseconds').replace('+00:00','Z')
begin=o.AbsoluteDate(utc(0),o.UTC)
earth=o.OneAxisEllipsoid(6378137.,1/298.257223563,o.ITRF)
sites={}
rows={}
for line in source('od_test_Lageos2.in'):
    m=re.match(r'ground.station.(name|longitude|latitude|altitude|range.sigma)\s+\[(\d+)\]\s*=\s*(\S+)',line)
    if m:
        k,index,value=m.groups()
        rows.setdefault(index,{})[k]=value
for row in rows.values():
    latitude,longitude,altitude=[float(row[k]) for k in ['latitude','longitude','altitude']]
    assert float(row['range.sigma'])==20
    sites[row['name']]=[latitude,longitude,altitude]

cpf=np.array([[float(v[3]),*map(float,v[5:8])] for line in source('lageos2_cpf_160213_5441.sgf')
              if (v:=line.split()) and v[0]=='10' and v[2]=='57431'])
assert np.all(np.diff(cpf[:,0])==300)
def coord(t):
    # Local degree 11 interpolation avoids a high-order global polynomial.
    i=int(np.clip(np.searchsorted(cpf[:,0],t)-6,0,len(cpf)-12))
    q=cpf[i:i+12]
    interpolator=BarycentricInterpolator(q[:,0]-t,q[:,1:],rng=1)
    return Vector3D(*map(float,interpolator(0.))), Vector3D(*map(float,interpolator.derivative(0.)))
def state(t):
    fixed=PVCoordinates(*coord(t))
    transform=o.ITRF.getTransformTo(o.TEME,begin.shiftedBy(float(t)))
    pv=transform.transformPVCoordinates(fixed)
    return [ms+t*1000,*[v/1000 for v in [*pv.getPosition().toArray(),*pv.getVelocity().toArray()]]]

eop=[]
arc=o.Constants.ARC_SECONDS_TO_RADIANS
for day in [-1,0,1,2]:
    date=begin.shiftedBy(float(day*86400))
    pole=o.EOP.getPoleCorrection(date)
    eq=o.EQUINOX.getEquinoxNutationCorrection(date)
    cip=o.EOP.getNonRotatinOriginNutationCorrection(date)
    eop.append([ms+day*86400000,o.EOP.getUT1MinusUTC(date),pole.getXp()/arc,pole.getYp()/arc,
                'OBS',eq[0]/arc,eq[1]/arc,cip[0]/arc,cip[1]/arc])

stations={}
records=[]
omitted=0
crd=source('lageos2_20160214.npt')
for line_no,line in enumerate(crd):
    v=line.split()
    if not v:continue
    v[0]=v[0].lower()
    if v[0]=='h2':
        code=v[1]
        lat,lon,h=sites[v[2]]
        point=o.GeodeticPoint(radians(lat),radians(lon),h)
        site=TopocentricFrame(earth,point,code)
    if v[0]=='h4':
        include=list(map(int,v[2:5]))==[2016,2,13]
        assert v[-2]=='2' and v[15:17]==['0','0']
        weather=[]
        for upcoming in crd[line_no+1:]:
            if upcoming[:2].lower() in ('h4','h8'):break
            if upcoming.startswith('20 '):weather.append(list(map(float,upcoming.split()[1:5])))
    if v[0]=='c0':
        wavelength=float(v[2])
    if v[0]!='11':continue
    assert v[4]=='2'
    if not include:
        omitted+=1
        continue
    t0,tof=map(float,v[1:3])
    t=round((t0+tof*.5)*1000)/1000
    dt=begin.shiftedBy(t)
    stations[code]=[lat,lon,h]
    q=coord(t)[0]
    track=site.getTrackingCoordinates(q,o.ITRF,dt)
    tempRecord=min(weather,key=lambda row:abs(row[0]-t))
    _,mb,k,humidity=tempRecord
    pressure=100*mb
    vapor=CIPM2007().waterVaporPressure(pressure,k,humidity/100)
    env=PressureTemperatureHumidity(h,pressure,k,vapor,float('nan'),float('nan'))
    model=MendesPavlisModel(ConstantPressureTemperatureHumidityProvider(env),wavelength,Unit.parse('nm'))
    delay=model.pathDelay(track,point,model.getParameters(),dt).getDelay()
    m=dict(station='point:'+code,utc=utc(t),kind='range',unit='m',value=tof*299792458/2,
           sigma=20,bias=delay-.251,biasSigma=2)
    records.append((t,m,dict(rangeM=track.getRange(),elevationDeg=degrees(track.getElevation()),pathM=delay,
                     tofS=tof,transmitS=t0,pressureHpa=mb,temperatureK=k,humidityPct=humidity)))

records.sort(key=lambda x:x[0])
assert all(48600<=t<=85500 for t,_,_ in records)
result=dict(source='Orekit 13.1 public LAGEOS-2 test observations',orekit=version('orekit-jpype'),
            digests=files,epoch=utc(48600),end=utc(85500),cutoff=utc(82800),excludedDay=omitted,
            stations=stations,seed=[state(t) for t in range(48600,85501,30)],
            product=dict(measurements=[r[1] for r in records],eop=eop),comparison=[r[2] for r in records])
path=HERE/'inputs'/'tracking-lageos.json'
path.write_text(json.dumps(result,separators=(',',':'),allow_nan=False)+'\n',encoding='utf8')
print(path,len(records),'normal points;',len(result['seed']),'nominal states;',omitted,'outside CPF')
