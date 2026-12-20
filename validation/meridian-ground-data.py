"""Fetch only site weather input data. Mission and link modeling run in the browser."""
import json,hashlib,sys,time,math
import csv
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.request import urlopen
from urllib.parse import urlencode
BASE=Path(__file__).resolve().parents[1]/'output'/'Meridian-Month'
RAW=BASE/'weather-source'
RAW.mkdir(parents=True,exist_ok=True)
UTC=timezone.utc
start=datetime(2026,11,15,tzinfo=UTC)
times=[(start+timedelta(hours=i)).strftime('%Y-%m-%dT%H:%M') for i in range(722)]
COUNT=len(times)-1
ilrs='https://ilrs.gsfc.nasa.gov/network/stations/active/'
igs='https://network.igs.org/'
ssc='https://sscspace.com/services/satellite-ground-stations/our-stations/'
galileo='https://www.esa.int/Applications/Satellite_navigation/Galileo_IOV_Ground_Stations'
laser='Satellite laser ranging site'
gnss='GNSS reference site'
rf='Communications ground station'
sites=[
('Badary','Badary, Russia',51.77,102.2354,.8033,laser,ilrs+'BADL_general.html'),
('Warkworth','Warkworth, New Zealand',-36.434405,174.662780,.111305,gnss,igs+'WARK00NZL','https://ivscc.gsfc.nasa.gov/sessions/stations/ww/'),
('Zelenchukskaya','Zelenchukskaya, Russia',43.7887,41.5654,1.1554,laser,ilrs+'ZELL_general.html'),
('Santiago','Santiago, Chile',-33.150288,-70.668553,.723075,'GNSS reference in the Santiago ground station area',igs+'SANT00CHL',ssc+'santiago-station/'),
('Svetloe','Svetloe, Russia',60.5332,29.7805,.069,laser,ilrs+'SVEL_general.html'),
('Clewiston','Clewiston, Florida, USA',26.75,-81.05,None,rf,ssc),
('PuntaArenas','Punta Arenas, Chile',-52.93,-70.85,None,rf,ssc),
('Siracha','Siracha, Thailand',13.10,100.93,None,rf,ssc),
('SouthPoint','South Point, Hawaii, USA',19.01,-155.66,None,rf,ssc),
('Dongara','Western Australia Space Center, Australia',-29.05,115.35,None,rf,ssc),
('NorthPole','North Pole, Alaska, USA',64.80,-147.50,None,rf,ssc),
('Maspalomas','Maspalomas, Canary Islands, Spain',27.762889,-15.6338,.2051,rf,'https://www.esa.int/Enabling_Support/Operations/ESA_Ground_Stations/Maspalomas_station'),
('SantaMaria','Santa Maria, Azores, Portugal',36.99725,-25.135722,.276,rf,'https://www.esa.int/Enabling_Support/Operations/ESA_Ground_Stations/Santa_Maria_station'),
('Kourou','Kourou, French Guiana',5.251439,-52.804664,-.0147,rf,'https://www.esa.int/articles/about-us/directorates/operations/esa-ground-stations/kourou-station'),
('Hartebeesthoek','Hartebeesthoek, South Africa',-25.884,27.71,None,'Galileo sensor site at the satellite applications centre',galileo,'https://www.sansa.org.za/products-and-services/space-operations/'),
('Guam','Dededo, Guam',13.589331,144.868358,.201914,gnss,igs+'GUAM00GUM'),
('Ascension','Ascension Island, South Atlantic',-7.916281,-14.332664,.038,gnss,igs+'ASCG00SHN'),
('Libreville','Libreville, Gabon',.353899,9.672126,.03149,'GNSS site in the Libreville tracking area',igs+'NKLG00GAB','https://www.esa.int/articles/about-us/directorates/operations/ixv-mission-timeline'),
('Tahiti','Papeete, French Polynesia',-17.511,-149.435,None,'Galileo uplink and sensor site',galileo),
('Katsuura','Katsuura, Japan',35.2,140.3,None,rf,'https://global.jaxa.jp/projects/rockets/h2a/f8/pdf/f8_tksc.pdf#page=6'),
('AliceSprings','Alice Springs, Australia',-23.670111,133.885522,.6032,'GNSS site in the Alice Springs ground station area',igs+'ALIC00AUS','https://www.ga.gov.au/scientific-topics/space/our-satellite-and-ground-station-network'),
('Noumea','Boulouparis, New Caledonia',-21.894,165.97,None,'Galileo uplink and sensor site',galileo),
]
fields={'precipitationMm':('precipitation','mm',1),'rainMm':('rain','mm',1),'temperatureC':('temperature_2m','°C',0),'windMps':('wind_speed_10m','m/s',0),'cloudPct':('cloud_cover','%',0)}
def weather(item):
    key,name,lat,lon,h,kind,source,*links=item
    query=dict(latitude=lat,longitude=lon,start_date='2026-11-15',end_date='2026-12-15',hourly=','.join(x[0] for x in fields.values()),wind_speed_unit='ms',timezone='GMT')
    url='https://archive-api.open-meteo.com/v1/archive?'+urlencode(query,safe=',')
    dest=RAW/(key+'.json')
    if '--refresh' in sys.argv or not dest.exists():
        for attempt in range(3):
            try:
                with urlopen(url,timeout=40) as f:
                    payload=f.read()
                    data=json.loads(payload)
                    assert data['hourly']['time'][:COUNT+1]==times
                    record={'url':url,'httpDate':f.headers.get('Date'),'sha256':hashlib.sha256(payload).hexdigest(),'response':data}
                    dest.write_text(json.dumps(record,ensure_ascii=False,separators=(',',':')),encoding='utf8')
                break
            except Exception as e:
                if attempt==2:raise
                print(key,'retry',e,flush=True)
                time.sleep(2+attempt)
    record=json.loads(dest.read_text(encoding='utf8'))
    assert record['url']==url,(key,'Use --refresh if site input coordinates change.')
    data=record['response']
    assert data['hourly']['time'][:COUNT+1]==times and data['utc_offset_seconds']==0
    assert abs(data['latitude']-lat)<.4 and abs(data['longitude']-lon)<.4
    site=dict(id=key,name=name,latDeg=lat,lonDeg=lon,heightKm=h if h is not None else data['elevation']/1000,
        maskDeg=6,sourceId='',source=source,otherSources=links,siteType=kind,
        heightSource=source if h is not None else 'Open-Meteo elevation at request',
        gridLatDeg=data['latitude'],gridLonDeg=data['longitude'],weatherSource='weather-source/'+key+'.json')
    for k,(field,unit,offset) in fields.items():
        assert data['hourly_units'][field]==unit, data['hourly_units']
        x=data['hourly'][field][offset:COUNT+offset]
        assert len(x)==COUNT and all(a is not None and math.isfinite(a) for a in x),(key,k,x.count(None))
        assert min(x)>=(-100 if k=='temperatureC' else 0) and (k!='cloudPct' or max(x)<=100)
        site[k]=x
    print(key,record['httpDate'],COUNT,flush=True)
    return site
if __name__=='__main__':
    from concurrent.futures import ThreadPoolExecutor
    subset=sites[:5] if '--base' in sys.argv else sites
    with ThreadPoolExecutor(max_workers=3) as work:
        stations=list(work.map(weather,subset))
    package={'startUtc':'2026-11-15T00:00:00Z','stepS':3600,'count':COUNT,
        'source':'https://open-meteo.com/en/docs/historical-weather-api',
        'interval':'Accumulations for the indexed hour, instantaneous values at its start, all UTC.',
        'stations':stations}
    (BASE/'ground-data.json').write_text(json.dumps(package,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    with (BASE/'station-inputs.csv').open('w',encoding='utf8',newline='') as f:
        names=['id','name','latDeg','lonDeg','heightKm','maskDeg','siteType','source','otherSources','heightSource','gridLatDeg','gridLonDeg','weatherSource']
        out=csv.writer(f);out.writerow(names)
        for st in stations:
            out.writerow([' | '.join(st[k]) if k=='otherSources' else st[k] for k in names])
    with (BASE/'station-weather.csv').open('w',encoding='utf8',newline='') as f:
        out=csv.writer(f);out.writerow(['station','startUtc','endUtc',*fields])
        for st in stations:
            for i in range(COUNT):
                out.writerow([st['id'],times[i]+'Z',times[i+1]+'Z',*[st[k][i] for k in fields]])
