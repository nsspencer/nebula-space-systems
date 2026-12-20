"""Fetch and verify weather input only. All simulation runs in browser workers."""
from __future__ import annotations
import csv
from datetime import datetime, timedelta, timezone
import hashlib
import json
from math import isfinite
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import urlopen

OUT=Path(__file__).resolve().parents[1]/"output"
BASE=OUT/"Meridian-Year"/"weather"
RAW=BASE/"weather-source"
START=datetime(2025,12,15,tzinfo=timezone.utc)
COUNT=365*24+1
TIMES=[(START+timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(COUNT+1)]
ARCHIVE="https://archive-api.open-meteo.com/v1/archive?"

def read_site(site):
    original={k:site[k] for k in ("id","latDeg","lonDeg","heightKm","maskDeg")}
    name=original["id"]
    assert name.isalnum()
    path=RAW/(name+".json")
    endpoint=ARCHIVE+urlencode(dict(latitude=site["latDeg"],longitude=site["lonDeg"],
        start_date=TIMES[0][:10],end_date=TIMES[-1][:10],hourly="rain,wind_speed_10m",
        wind_speed_unit="ms",timezone="GMT"),safe=",")
    def verify(data):
        assert data["utc_offset_seconds"]==0
        assert abs(data["latitude"]-site["latDeg"])<.4 and abs(data["longitude"]-site["lonDeg"])<.4
        assert data["hourly_units"]["rain"]=="mm" and data["hourly_units"]["wind_speed_10m"]=="m/s"
        h=data["hourly"]
        assert h["time"][:COUNT+1]==TIMES
        for k in ("rain","wind_speed_10m"):
            values=h[k][:COUNT+1]
            assert len(values)==COUNT+1 and all(v is not None and isfinite(v) and v>=0 for v in values),(name,k,values.count(None))
    if not path.exists():
        for attempt in range(3):
            try:
                with urlopen(endpoint,timeout=55) as req:
                    raw=req.read()
                    verify(json.loads(raw))
                    path.write_bytes(raw)
                    path.with_suffix(".txt").write_text(req.headers.get("Date",""),encoding="utf8")
                break
            except Exception as err:
                if attempt==2:raise
                print(name,"retry",err,flush=True)
                time.sleep(2**attempt)
    raw=path.read_bytes()
    data=json.loads(raw)
    verify(data)
    record={k:site[k] for k in ("id","name","siteType","latDeg","lonDeg","heightKm","heightSource","source","otherSources")}
    record["otherSources"]=" | ".join(record["otherSources"])
    record.update(gridLatDeg=data["latitude"],gridLonDeg=data["longitude"],request=endpoint,
        responseTime=path.with_suffix(".txt").read_text(encoding="utf8"),
        file="weather-source/"+path.name,sha256=hashlib.sha256(raw).hexdigest())
    original.update(rainMm=data["hourly"]["rain"][1:COUNT+1],windMps=data["hourly"]["wind_speed_10m"][:COUNT])
    print(name,record["responseTime"],COUNT,flush=True)
    return original,record

if __name__=="__main__":
    from concurrent.futures import ThreadPoolExecutor
    RAW.mkdir(parents=True,exist_ok=True)
    reference=json.loads((OUT/"Meridian-Month"/"ground-data.json").read_text(encoding="utf8"))
    with ThreadPoolExecutor(max_workers=2) as pool:
        stations,rows=zip(*pool.map(read_site,reference["stations"]))
    package=dict(startUtc=TIMES[0]+":00Z",stepS=3600,count=COUNT,
        source="https://open-meteo.com/en/docs/historical-weather-api",
        attribution="Hourly weather by Open-Meteo (ECMWF and Copernicus contributions), CC BY 4.0. UTC intervals with preceding-hour rain aligned to interval start.",
        license="https://creativecommons.org/licenses/by/4.0/",stations=stations)
    with (BASE/"station-inputs.csv").open("w",encoding="utf8",newline="") as stream:
        out=csv.DictWriter(stream,fieldnames=list(rows[0]))
        out.writeheader()
        out.writerows(rows)
    (BASE/"ground-data.json").write_text(json.dumps(package,separators=(",",":")),encoding="utf8")
    print(len(stations),"sites",len(stations)*COUNT,"station-hours",flush=True)
