"""Ingest a static DEM sample grid. All mask, radio and spacecraft calculations run in the browser."""
from pathlib import Path
from urllib.error import HTTPError
import csv, hashlib, json, math, time
from urllib.parse import urlencode
from urllib.request import urlopen

BASE=Path(__file__).resolve().parents[1]/"output"/"Meridian-Year"/"weather"
RAW=BASE/"terrain-source"
RINGS=[250,650,1500,3500,8000,20000]
COUNT=16
RADIUS=6371000

def query(site):
    # Register the data acquisition grid in the source coordinate system.
    lat,lon=map(math.radians,(site["latDeg"],site["lonDeg"]))
    positions=[(site["latDeg"],site["lonDeg"])]
    for i in range(COUNT):
        a=2*math.pi*i/COUNT
        for m in RINGS:
            d=m/RADIUS
            phi=math.asin(math.sin(lat)*math.cos(d)+math.cos(lat)*math.sin(d)*math.cos(a))
            lam=lon+math.atan2(math.sin(a)*math.sin(d)*math.cos(lat),math.cos(d)-math.sin(lat)*math.sin(phi))
            positions.append((math.degrees(phi),(math.degrees(lam)+180)%360-180))
    xy={k:",".join(f"{p[i]:.5f}" for p in positions) for i,k in enumerate(["latitude","longitude"])}
    return "https://api.open-meteo.com/v1/elevation?"+urlencode(xy,safe=",")

def collect(s):
    name=s["id"]
    assert name.isalnum()
    path=RAW/(name+".json")
    url=query(s)
    def verify(payload):
        x=json.loads(payload)["elevation"]
        assert len(x)==1+COUNT*len(RINGS) and all(isinstance(v,(int,float)) and math.isfinite(v) and -500<=v<9000 for v in x)
        return x
    if not path.exists():
        # Each location counts against the public API's minute allowance.
        time.sleep(12)
        for j in range(3):
            try:
                with urlopen(url,timeout=35) as resp:
                    payload=resp.read()
                    verify(payload)
                    path.write_bytes(payload)
                    path.with_suffix(".txt").write_text(resp.headers.get("Date",""),encoding="utf8")
                break
            except Exception as e:
                if j==2:raise
                print(name,e,flush=True)
                if isinstance(e,HTTPError) and e.code==429:
                    time.sleep(max(65,int(e.headers.get("Retry-After","65"))))
                else:
                    time.sleep(1+j)
    payload=path.read_bytes()
    s["terrain"]={"bearings":COUNT,"distancesM":RINGS,"elevationsM":verify(payload)}
    print(name,len(s["terrain"]["elevationsM"]),"DEM samples",flush=True)
    return {"id":s["id"],"source":"terrain-source/"+path.name,"responseTime":path.with_suffix(".txt").read_text(encoding="utf8"),
        "sha256":hashlib.sha256(payload).hexdigest(),"request":url}

if __name__=="__main__":
    RAW.mkdir(parents=True,exist_ok=True)
    data=json.loads((BASE/"ground-data.json").read_text(encoding="utf8"))
    results=[collect(s) for s in data["stations"]]
    with (BASE/"terrain-inputs.csv").open("w",encoding="utf8",newline="") as out:
        writer=csv.DictWriter(out,fieldnames=list(results[0]))
        writer.writeheader()
        writer.writerows(results)
    data["terrainSource"]="https://open-meteo.com/en/docs/elevation-api"
    data["terrainAttribution"]="Copernicus DEM GLO-90 via Open-Meteo, https://doi.org/10.5270/ESA-c5d3d65. Selected radial samples."
    (BASE/"ground-data-terrain.json").write_text(json.dumps(data,separators=(",",":")),encoding="utf8")
    print(len(results),"sites",len(results)*(1+COUNT*len(RINGS)),"samples")
