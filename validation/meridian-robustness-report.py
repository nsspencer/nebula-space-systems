"""Audit the frozen design and exact GUI exports independently of the comparison summary."""
from pathlib import Path
from statistics import mean,correlation
from math import log,sqrt,cos,exp,pi
from hashlib import sha256
import json, csv
from collections import Counter
from copy import deepcopy
root=Path(__file__).resolve().parents[1]/'output'/'Meridian-Robustness'
def js(name):return json.loads((root/(name+'.json')).read_text(encoding='utf8'))
def rows(name):
    with (root/(name+'.csv')).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def table(name,items):
    with (root/(name+'.csv')).open('w',encoding='utf8',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(items[0])); w.writeheader();w.writerows(items)
def config(name):return js('meridian-'+name)['project']['workspace']['engineering']
plan=js('freeze')
assert sha256((root/'meridian-site-trade.json').read_bytes()).hexdigest()==plan['tradeSha256']
selected=config('selected')
test=config('holdout')
n=plan['draws']
assert n==2048
assert selected['operations']['stations'][1]==plan['station']
expected=deepcopy(selected)
expected['study'].update(alternatives=plan['control'],draws=n,seed=plan['seed'],sampler=plan['sampler'])
expected['signals']['clock']['seed']=plan['clockSeed']
assert expected==test
assert test['study']['requireCompliance'] and test['study']['minimumPassPct']==100
assert test['operations']['requests']['deadlineS']==2400
assert test['study']['criteria']==[dict(metric='onTimePct',operator='atLeast',limit=80),dict(metric='minBatteryPct',operator='atLeast',limit=25)]
def stream(*keys):
    j=0
    while True:
        block=sha256(json.dumps(['Meridian/trades/v1',*keys,j],separators=(',',':')).encode()).hexdigest()
        for k in range(0,52,13):yield (int(block[k:k+13],16)+.5)/(2**52)
        j+=1
def cdf(z):
    t=1/(1+.2316419*abs(z))
    y=.3989422804*exp(-z*z/2)*t*(.31938153+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))))
    return y if z<0 else 1-y
def draw(i):
    u=stream('inputs',plan['seed'],i)
    def gaussian():return sqrt(-2*log(next(u)))*cos(2*pi*next(u))
    groups={};vs={}
    for v in test['study']['uncertainties']:
        assert v['enabled']
        g=v['group']
        if g not in groups:groups[g]=gaussian()
        x=v['rho']*groups[g]+sqrt(1-v['rho']**2)*gaussian()
        vs[v['path']]=v['low']+(v['high']-v['low'])*cdf(x) if v['distribution']=='uniform' else v['low']+v['high']*x
    return vs,1+int(next(stream('clock',plan['seed'],i,plan['clockSeed']))*2147483646)
data=js('holdout-trials')
index={(r['design'],r['trial']):r for r in data}
assert len(data)==len(index)==2*n
prior=js('original-trials')
keys=[x['path'] for x in test['study']['uncertainties']]
old={tuple(t[k] for k in keys) for t in prior}
seen=set();seeds=set();paired=[];max_error=0
def audit(r):
    assert r['requested']==52 and r['status'] in ['pass','fail']
    assert abs(r['onTimePct']-100*r['delivered']/52)<1e-10
    good=(r['delivered']>=42 and r['minBatteryPct']>=25 and r['passed']==8 and all(r[k]==0 for k in
          ['failed','unknown','waived','stale','gateFailures','gateUnknown','gateWaived','budgetFailures','budgetUnknown']))
    assert good==r['pass'] and good==r['feasible']
    return good
for i in range(n):
    a=index['Previous site',i+1]; b=index['Reference',i+1]
    values,noise=draw(i)
    for k,v in values.items():
        assert a[k]==b[k]
        max_error=max(max_error,abs(v-a[k]))
    tup=tuple(a[k] for k in keys)
    assert tup not in old and tup not in seen
    seen.add(tup);seeds.add(noise)
    paired.append(dict(trial=i+1,**{k:a[k] for k in keys},clockSeed=noise,previousPass=audit(a),northPass=audit(b),
        previousDelivered=a['delivered'],northDelivered=b['delivered'],northCaptured=b['captured'],gain=b['delivered']-a['delivered'],
        northBatteryFloorPct=b['minBatteryPct'],northClockP95Ns=b['clockP95Ns'],northPeakCpuPct=b['peakCpuPct'],
        previousMeanLatencyS=a['meanLatencyS'],northMeanLatencyS=b['meanLatencyS']))
assert max_error<1e-9
table('validation-pairs',paired)
def summary(name,rr):
    k=sum(audit(r) for r in rr)
    return dict(design=name,draws=len(rr),passes=k,passPct=100*k/len(rr),worstDelivered=min(r['delivered'] for r in rr),
      meanDelivered=mean(r['delivered'] for r in rr),meanOnTimePct=mean(r['onTimePct'] for r in rr),
      meanLatencyS=mean(r['meanLatencyS'] for r in rr),minBatteryPct=min(r['minBatteryPct'] for r in rr),
      maxClockP95Ns=max(r['clockP95Ns'] for r in rr),peakCpuPct=max(r['peakCpuPct'] for r in rr))
trade=js('trade-trials')
compare=[summary(name if name!='Reference' else 'Previous site',[r for r in trade if r['design']==name]) for name in dict.fromkeys(t['design'] for t in trade)]
table('design-comparison',compare)
valid=[summary(label,[r for r in data if r['design']==name]) for name,label in [('Previous site','Previous site'),('Reference','North site')]]
table('validation-summary',valid)
for v,r in zip(valid,['Previous site','Reference']):
    ui=next(s for s in js('holdout-summary') if s['design']==r)
    assert ui['valid']==n and ui['passPct']==v['passPct']
for k in keys:
    vec=[r[k] for r in paired];print(k,min(vec),max(vec),correlation(vec[:-1],vec[1:]))
stat=dict(results=valid,distinctInputVectors=len(seen),distinctClockSeeds=len(seeds),overlapClockSeeds=len(seeds.intersection({172+31*j for j in range(32)})),
   maxInputError=max_error,deliveryImprovements=sum(p['gain']>0 for p in paired),deliveryLosses=sum(p['gain']<0 for p in paired),
   oneSided95LowerPassPct=100*.05**(1/n) if valid[1]['passes']==n else None,
   distribution={k:Counter(p[k] for p in paired) for k in ('previousDelivered','northDelivered')})
(root/'verification.json').write_text(json.dumps(stat,indent=2),encoding='utf8')
print(json.dumps(stat,indent=2))
def number(x):return f'{float(x):.1f}'
slack={x['trial']:float(x['worstSlackS']) for x in rows('stress-and-replay') if x['kind']=='original failures'}
assert len(slack)==5 and valid[1]['passes']==2048 and valid[0]['passes']==1733
assert len([x for x in rows('selected-products') if x['status']=='delivered'])==250
designs={'Previous site':'9 Mbit/s','Double rate':'18 Mbit/s','High rate':'50 Mbit/s','Scheduled relay':'2 Mbit/s relay','South site':'43.5°S 172.6°E','Central site':'41.3°S 174.8°E','North site':'37°S 175°E'}
plot=dict(pairs=[[round(row['operations.network.groundProcessingS'],5),row['previousDelivered'],row['northDelivered']] for row in paired],
          diagnosis=[[x['trial'],number(x['weatherLossPct'])+'%',number(x['groundProcessingS'])+' s',x['late'],x['delivered'],50,number(slack[x['trial']])+' s'] for x in rows('diagnosis')],
          choices=[[x['design'],designs[x['design']],str(x['passes'])+'/32',x['worstDelivered'],number(x['meanOnTimePct'])+'%',number(x['meanLatencyS'])+' s'] for x in compare])
template=Path(__file__).with_name('meridian-report.html').read_text(encoding='utf8')
(root/'Meridian.html').write_text(template.replace('__DATA__',json.dumps(plot,separators=(',',':'))),encoding='utf8')
