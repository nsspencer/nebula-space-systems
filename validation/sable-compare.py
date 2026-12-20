"""Validate both shipped Sable packages. Run from the project root after sable-studio.mjs."""
import argparse
import csv
import json
import subprocess
from pathlib import Path
import numpy as np

from sable_reference import Channel, grid_coords, durations, windows, ROOT
from sable_orekit import build

SOURCE=ROOT/'output'/'Sable'
OUT=ROOT/'output'/'Sable-validation'
CACHE=ROOT/'.orbital-cache'
FIELDS={
    # label, unit, scale, absolute comparison limit
    'rangeKm':('Slant range','mm',1e6,.2),
    'delayS':('Light time','ps',1e12,1),
    'radialKmS':('Projected speed','mm/s',1e6,.1),
    'elevation':('Elevation','°',1,1e-7),
    'rxOff':('Array off-axis angle','°',1,1e-7),
    'dopplerHz':('Doppler','Hz',1,.001),
    'lightTimeDopplerHz':('One-way light-time Doppler','Hz',1,.001),
    'freeSpaceDb':('Free-space loss','dB',1,1e-6),
    'clearDb':('Clear-sky loss','dB',1,1e-6),
    'txGainDbi':('Transmit gain','dB',1,1e-6),
    'rxGainDbi':('Receive gain','dB',1,.0001),
    'eirpDbw':('EIRP','dB',1,1e-6),
    'powerDbw':('Antenna power','dB',1,.0001),
    'noiseK':('System temperature','K',1,1e-9),
    'noiseDbw':('Thermal noise','dB',1,1e-9),
    'gainToTempDbK':('Receiver G/T','dB',1,.0001),
    'passbandDbw':('Filtered input','dB',1,.0001),
    'cn0':('C/N₀','dB',1,.0001),
    'cin0':('C/(N+I)₀','dB',1,.0001),
    'snrDb':('In-band C/N','dB',1,.0001),
    'sinrDb':('In-band C/(N+I)','dB',1,.0001),
    'sensitivityDbw':('Sensitivity','dB',1,1e-9),
    'overloadDb':('Overload headroom','dB',1,.0001),
    'outputDbw':('Receiver output','dB',1,.0001),
    'marginDb':('Service margin','dB',1,.0001)
}

class Metrics:
    def __init__(self):
        self.rows={}
    def add(self,label,unit,limit,delta):
        values=np.asarray(delta,dtype=float)
        assert values.size and np.isfinite(values).all(),label
        row=self.rows.setdefault(label,dict(label=label,unit=unit,count=0,max=0,sumsq=0.,limit=limit))
        row['count']+=values.size
        row['max']=max(row['max'],float(np.max(abs(values))))
        row['sumsq']+=float(np.sum(values**2))
    def finish(self):
        for row in self.rows.values():
            row['rms']=(row.pop('sumsq')/row['count'])**.5
            row['passed']=row['max']<=row['limit']
        return list(self.rows.values())

def write_json(file,record):
    file.write_text(json.dumps(record,allow_nan=False,separators=(',',':'),
                               default=lambda x:x.item()),encoding='utf8')

def compare(project,studio,mode,orbit,itrf,output,fixture,step):
    t=np.arange(0,orbit.duration+.1,1.)
    assert studio['start']==project['start'] and studio['time']==(project['time']-project['start'])/1000
    pv=np.asarray(studio['statesTeme'])
    assert np.array_equal(pv[:,0],t)
    r,v,*_=orbit(t)
    metrics=Metrics()
    metrics.add('Orbit position','mm',.01,1e6*np.linalg.norm(r-pv[:,1:4],axis=-1))
    metrics.add('Orbit velocity','mm/s',1e-4,1e6*np.linalg.norm(v-pv[:,4:],axis=-1))
    links,maps={},{}
    assert len(project['targets'])==len(studio['links'])==3
    with (output/(mode+'-links.csv')).open('w',newline='',encoding='utf8') as f:
        w=csv.writer(f)
        w.writerow(['station','seconds_since_start','qualified','reference_qualified']+
                   [prefix+key for key in FIELDS for prefix in ('app_','reference_')])
        for site in project['targets']:
            name=site['label']
            ch=Channel(project,site,orbit)
            if name=='Ochre':primary=ch
            actual=studio['links'][name]
            b=ch.budget(t)
            b['lightTimeDopplerHz']=orbit.doppler[name]
            horizon=np.array(windows(ch,t,b,'elevation'))
            edges=np.array(windows(ch,t,b,'score'))
            alt=Channel(project,site,itrf)
            shift=1000*(windows(alt,t,alt.budget(t),'score')-edges)
            info=links[name]={'referenceVisible':horizon.tolist(),'referenceQualified':edges.tolist(),
                              'itrShiftMs':shift.tolist(),'external':ch.external_check(b)}
            for key,label in [('visible','Horizon edges'),('qualified','Reception edges'),('timeline','Timeline edges')]:
                pair,=actual[key]
                info[key]=pair
                ref=horizon if key=='visible' else edges
                metrics.add(label,'ms',1.01,1000*(pair-ref))
                if key=='qualified':
                    metrics.add('Reception duration','ms',1.01,1000*(np.diff(pair)-np.diff(ref)))
            ext=info['external']
            metrics.add('Link Budget · signal','dB',1e-10,ext['signalDb'])
            metrics.add('Link Budget · corrected C/(N+I)','dB',1e-10,ext['siSinrDb'])
            metrics.add('Link Budget · temperature','K',1e-10,ext['noiseErrorK'])
            samples=actual['samples']
            assert np.array_equal([x['t'] for x in samples],t)
            visible=b['elevation']>=0
            qual=b['score']>=0
            for key,truth in [('visible',visible),('qualified',qual)]:
                metrics.add(key.capitalize()+' sample mismatch','flag',0,
                            np.not_equal([s[key] for s in samples],truth))
            metrics.add('Missing or spurious margin','flag',0,
                        np.not_equal([s['marginDb'] is not None for s in samples],visible))
            indices=np.flatnonzero(visible)
            series=[t]
            data={}
            for key,(label,unit,scale,limit) in FIELDS.items():
                if key=='lightTimeDopplerHz' and key not in samples[0] and output!=OUT:
                    # This optional mode did not exist in the original archived run.
                    data[key]=np.full_like(t,np.nan),orbit.doppler[name]
                    continue
                measured=np.asarray([s[key] for s in samples],dtype=float)
                reference=np.broadcast_to(b[key],t.shape)
                metrics.add(label,unit,limit,scale*(measured[visible]-reference[visible]))
                data[key]=(measured,reference)
            for key in ['sinrDb','dopplerHz','marginDb']:
                series.extend(data[key])
            info['series']=np.array(series).T[visible].tolist()
            for i in indices:
                w.writerow([name,int(t[i]),samples[i]['qualified'],int(qual[i])]+
                           [col[i] for item in data.values() for col in item])
            tests=fixture['links'][name]={'visible':horizon.tolist(),'qualified':edges.tolist(),'samples':[]}
            # Include the worst gain null, both sides of closest approach and qualified samples.
            good=np.flatnonzero(qual)
            chosen=[indices[0],indices[-1],indices[len(indices)//4],indices[len(indices)*3//4],
                    good[0],good[-1],good[len(good)//2],indices[np.argmin(b['rxGainDbi'][visible])]]
            for i in sorted(set(chosen)):
                tests['samples'].append(dict(t=int(t[i]),**{k:ref[i] for k,(_,ref) in data.items()}))
    for key,stat in [('margin','instant'),('duration','duration')]:
        coords=grid_coords(project,stat)
        a=np.array(studio[key],float)
        assert np.allclose(a[:,:3],coords,atol=1e-10,rtol=0), 'Grid ordering or coordinates changed'
        values=a[:,3]
        if key=='margin':
            ref=primary.budget(studio['time'],coords)['marginDb']
            metrics.add('Margin grid','dB',.01,values-ref)
            metrics.add('Margin ≥ −12 dB','dB',1e-5,(values-ref)[ref>=-12])
            metrics.add('Margin sign mismatch','flag',0,(values>=0)!=(ref>=0))
        else:
            ref=durations(primary,coords,orbit.duration,step)
            metrics.add('Duration grid','ms',1.05,1000*(values-ref))
            metrics.add('Coverage mismatch','flag',0,(values>0)!=(ref>0))
        maps[key]=dict(n=len(a),width=len(np.unique(coords[:,1])),reference=ref.tolist(),actual=values.tolist())
        print(mode,key,'maximum absolute error',np.max(abs(values-ref)),'at',coords[np.argmax(abs(values-ref))])
        with (output/(mode+'-'+key+'.csv')).open('w',newline='',encoding='utf8') as f:
            unit='dB' if key=='margin' else 's'
            w=csv.writer(f)
            w.writerow(['latitude_deg','longitude_deg','height_km','app_'+unit,'reference_'+unit,'app_minus_reference_'+unit])
            w.writerows(np.column_stack((coords,values,ref,values-ref)))
        chosen=[0,len(ref)//2,len(ref)-1,np.argmax(ref),np.argmin(ref),np.argmax(abs(values-ref))]
        chosen.extend(np.argsort(abs(ref) if key=='margin' else np.where(ref>0,ref,np.inf))[:4])
        fixture[key]=[[int(i),*coords[i],ref[i]] for i in sorted(set(chosen))]
    rows=metrics.finish()
    for row in rows:
        if not row['passed']: print('FAIL',mode,row)
    return dict(links=links,maps=maps,metrics=rows,passed=all(r['passed'] for r in rows))

def compare_trades(package,orbit,output):
    # Recalculate all archived options from the orbit and authored hardware.
    # Only the columns/rows and the pass/fail threshold belong to the design grid.
    p=package['project']
    rows=package['study']['result']['rows']
    assert len(rows)==20
    t=np.arange(0,orbit.duration+.1,.25)
    channels=[Channel(p,s,orbit) for s in p['targets']]
    assert [c.label for c in channels]==['Ochre','Quartz','Salt']
    errors=[]
    feasible=wrong=0
    with (output/'trade.csv').open('w',newline='',encoding='utf8') as f:
        writer=csv.writer(f)
        writer.writerow(['case','columns','rows','site','archive_s','reference_s','difference_ms'])
        for row in rows:
            x,y=row['parameters']['p0'],row['parameters']['p1']
            times=[]
            for i,c in enumerate(channels):
                c.rx.update(columns=x,rows=y)
                start,end=windows(c,t,c.budget(t),'score')
                actual=row['m'+str(i)]
                times.append(end-start)
                errors.append(1000*(actual-times[-1]))
                writer.writerow([row['index']+1,x,y,c.label,actual,times[-1],errors[-1]])
            passes=min(times)>=40
            feasible+=int(passes)
            wrong+=int(row['feasible']!=passes)
    worst=float(np.max(np.abs(errors)))
    return dict(cases=len(rows),durations=len(errors),feasible=feasible,maxErrorMs=worst,
                classificationsChanged=wrong,passed=wrong==0 and worst<=1.01)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--before',action='store_true',help='Use the pre-change capture and isolate output in local cache')
    parser.add_argument('--write-checkpoints',action='store_true')
    parser.add_argument('--step',type=float,choices=(.25,.5,1.),default=.5)
    args=parser.parse_args()
    output=(CACHE/'sable-before') if args.before else OUT
    output.mkdir(exist_ok=True,parents=True)
    actual=json.loads((CACHE/('sable-studio-before.json' if args.before else 'sable-studio.json')).read_text(encoding='utf8'))
    patterns=json.loads(subprocess.check_output(['node','validation/sable-patterns.mjs'],cwd=ROOT))
    cases={}
    fixture={'limits':{k:lim/scale for k,(_,_,scale,lim) in FIELDS.items()}}
    for mode in ('study','selected'):
        package=json.loads((SOURCE/('Sable-'+mode+'.json')).read_text(encoding='utf8'))
        project=package['project']
        if mode=='study':
            orbit=build(project)
            other=build(project,itrf=True)
            trade=compare_trades(package,orbit,output)
            print('Archived array study',trade)
            initial=project
        else:
            assert all(project[k]==initial[k] for k in ('records','targets','start','end','time'))
        fixture[mode]={'links':{}}
        cases[mode]=compare(project,actual[mode],mode,orbit,other,output,fixture[mode],args.step)
    ok=patterns['passed'] and trade['passed'] and all(x['passed'] for x in cases.values())
    write_json(output/'results.json',dict(orbit=orbit.metadata,itrf=other.metadata,patterns=patterns,
                                           cases=cases,passed=ok,searchStep=args.step,trade=trade))
    if args.write_checkpoints and not args.before and ok:
        write_json(ROOT/'validation'/'sable-checkpoints.json',fixture)
    print('PASS' if ok else 'FAIL',output)
    if not ok: raise SystemExit(1)

if __name__=='__main__':
    main()
