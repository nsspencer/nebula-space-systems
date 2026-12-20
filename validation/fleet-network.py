"""Independent, fixture-specific transfer arithmetic from Orekit windows.

There are no station conflicts between satellites in this case. Decompose
into three single-server calendars. At each free instant choose the ready
capture or oldest file, whichever operation can start first. Storage and
energy bounds are verified nonbinding here. This deliberately implements no
general-purpose simulator and does not read application output.
"""
from pathlib import Path
from math import ceil
import json

HERE = Path(__file__).resolve().parent
TICK = 1000
DEADLINE = 1800*TICK
IMAGE_MS = 60000    # 120 decimal MB at 16 Mbit/s
TURN = 4000         # slew plus settle
RESERVED = (64800*TICK,65700*TICK)
STOP = 48*3600*TICK


def frames(cells):
    # Cover the feasible start intervals with the minimum number of
    # independent frame opportunities. Then take the earliest common time.
    windows = [(ceil(a*TICK),ceil(b*TICK)-1000,i)
               for i,c in enumerate(cells) for a,b in c['intervals']]
    assert all(a<=b for a,b,_ in windows)
    result = []
    while windows:
        limit=min(b for _,b,_ in windows)
        together=[(a,i) for a,b,i in windows if a<=limit]
        result.append(dict(earliest=max(a for a,_ in together),latest=limit,
                           sites=sorted(i for _,i in together),capture=None,transfers=[]))
        windows=[w for w in windows if w[0]>limit]
    return result


def network(row):
    for i,station in enumerate(row['terminals']):
        for start,end in station['intervals']:
            a,b=ceil(start*TICK),ceil(end*TICK)
            if i==0 and a<RESERVED[1] and b>RESERVED[0]:
                # The single reservation in this scenario covers the pass.
                assert a>=RESERVED[0] and b<=RESERVED[1]
                continue
            yield a,b,i


def schedule(row):
    requests=frames(row['cells'])
    station=sorted(network(row))
    pending=[]
    t,command=0,None
    while True:
        alternatives=[]
        for i,req in enumerate(requests):
            if 'status' in req:
                continue
            if req['capture'] is None:
                earliest=max(req['earliest'],t+(TURN if command not in [None,'camera'] else 0))
                if earliest>req['latest']:
                    req['status']='busy' if t>req['latest'] else 'slew'
                else:
                    alternatives.append((earliest,1,i,0,None))
            else:
                deadline=req['capture']+1000+DEADLINE
                slots=[(max(t+(TURN if command!=site else 0),a),0,i,min(b,deadline),site)
                       for a,b,site in station if a<deadline and b>t]
                slots=[s for s in slots if s[0]<s[3]]
                if not slots:
                    req['status']='partial' if req['transfers'] else 'no_capacity'
                else:
                    alternatives.append(min(slots))
        if not alternatives:
            break
        time,capture,index,until,site=min(alternatives)
        current=requests[index]
        if capture:
            current['capture']=time
            command='camera'
            t=time+1000
        else:
            remaining=IMAGE_MS-sum(b-a for a,b,_ in current['transfers'])
            t=min(time+remaining,until)
            current['transfers'].append([time,t,site])
            command=site
            if t-time==remaining:
                current['status']='delivered'
    captured=[o for o in requests if o['capture'] is not None]
    assert len(captured)*120 < 4096
    assert (len(captured)*(40 + 60*100)/3600) < 350-40
    return requests


def build():
    reference=json.loads((HERE/'fleet-reference.json').read_text())
    requests=[dict(r,bus=i) for i,b in enumerate(reference['fleet']) for r in schedule(b)]
    requests.sort(key=lambda o:o['earliest'])
    for i in range(2):
        transfers=sorted((a,b) for r in requests for a,b,j in r['transfers'] if i==j)
        assert all(a[1]<=b[0] for a,b in zip(transfers,transfers[1:]))
    area=[c['weight'] for c in reference['merged']]
    def pct(rows):
        return 100*sum(area[i] for i in {j for r in rows for j in r['sites']})/sum(area)
    captured=[r for r in requests if r['capture'] is not None]
    delivered=[r for r in captured if r['status']=='delivered']
    count=sum(b-a for r in captured for a,b,site in r['transfers'])*2000
    summary=dict(capturedPct=pct(captured),deliveredPct=pct(delivered),bytes=count,
                 images=len(captured),delivered=len(delivered))
    print(summary)
    (HERE/'fleet-network.json').write_text(json.dumps(dict(summary=summary,rows=requests),separators=(',',':'))+'\n')


if __name__=='__main__':
    build()
