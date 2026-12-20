"""Offline independent numerical benchmark for the named Meridian study only.

Inputs shared with Studio: receiver ephemeris and frame matrices, sun ephemeris,
nominal slot definitions, hardware settings, and simulated code/rate observations
for the inverse check. No calls to the production attitude, link or GNSS code.
"""
from pathlib import Path
import json
from datetime import datetime
import numpy as np
from scipy.spatial.transform import Rotation
from scipy.interpolate import CubicSpline

d = json.loads(Path(".orbital-cache/pnt/validation/cases.json").read_text(encoding="utf8"))
inputs = d["reference"]
def array(key):
    return np.array([r[key] for r in inputs])

def mag(x):
    return np.linalg.norm(x,axis=-1)

def unit(x):
    return x/mag(x)[...,None]

def inner(x,y):
    return (x*y).sum(axis=-1)

def deg(a):
    return np.degrees(np.arccos(np.clip(a,-1,1)))

t, sun, frame = array("t"), array("sun"), array("eci")
p,v = (np.array([r['rx'][k] for r in inputs]) for k in ("position","velocity"))
N = len(inputs)
c, spin = 299792458., 7.2921151467e-5
slots = np.array([[239.54,133.20,343.09,13.22],[52.37,144.75,281.39,175.79],
    [83.29,343.21,311.08,212.97],[106.64,236.86,6.57,138.77],
    [168.46,274.01,37.48,305.10],[210.30,316.64,76.62,106.76]])
names = [a+b for a in 'ABCDEF' for b in '1234']
v0 = np.radians(slots.ravel())
lon0 = np.radians(np.repeat(288.85+np.arange(6)*60-100.765,4))
w = spin+np.radians(.0402)/86400
s0 = d['start']*.001-datetime.fromisoformat('2016-12-31T23:59:43+00:00').timestamp()
dt = s0+t[:,None]
tilt = Rotation.from_euler('x',55,degrees=True).as_matrix()

# Independent vectorized circular motion. Rotate transmitted coordinates
# through Earth spin in flight. The final residual is much smaller than 1 mm.
def tx(delay):
    u = v0+2*w*(dt-delay)
    a = lon0-w*(dt-delay)-spin*delay
    x = np.stack([np.cos(u),np.sin(u),np.zeros_like(u)],axis=-1)@tilt.T
    return 26559800*np.stack([x[...,0]*np.cos(a)-x[...,1]*np.sin(a),
                                x[...,0]*np.sin(a)+x[...,1]*np.cos(a),x[...,2]],axis=-1)
tau = 0.
for _ in range(5):
    emitter = tx(tau)
    tau = mag(emitter-p[:,None,:])/c
ray = emitter-p[:,None,:]
sight = unit(ray)
# WGS84 normal from Bowring latitude. Ray minimum in scaled coordinates.
a,b = 6378137.,6356752.314245
x,y,z = p.T
r = np.hypot(x,y)
theta = np.arctan2(z*a,r*b)
lat = np.arctan2(z+(a*a-b*b)/b*np.sin(theta)**3,r-(a*a-b*b)/a*np.cos(theta)**3)
normal = np.stack([x/r*np.cos(lat),y/r*np.cos(lat),np.sin(lat)],axis=1)
elev = 90-deg(inner(normal[:,None,:],sight))
u0, du = p[:,None,:]/[a,a,b],ray/[a,a,b]
closest = u0+np.clip(-inner(u0,du)/inner(du,du),0,1)[...,None]*du
visible = (mag(closest)>1)&(elev>=-10)
# Body axes in ECEF from independent cross products and matrix rotations.
def triad(z,ref):
    z=unit(z)
    y=unit(np.cross(z,ref))
    return np.stack([np.cross(y,z),y,z],axis=1)

local = triad(p,v+np.cross([0,0,spin],p))
def body(pose):
    mode=pose['mode']
    if mode=='studio':
        return local
    if mode=='solar':
        return triad(p-sun,local[:,0])
    assert mode in ('tumble','inertial')
    rates = np.radians([pose['rate'+k+'DegS'] for k in 'XYZ'])
    delta = Rotation.from_rotvec(-t[:,None]*rates).as_matrix()
    return delta@local[0]@frame[0].T@frame

def blocked(origin,direction,box):
    # Vectorized line intersections with six box planes.
    lo,hi = np.split(np.array(box),2)
    with np.errstate(divide='ignore'):
        near=(lo-origin)/direction
        far=(hi-origin)/direction
    return np.maximum(0,np.minimum(near,far).max(-1)) < np.maximum(near,far).min(-1)

def reference_link(config,axes):
    hw=config['hardware']
    assert config['gnss']['maskDeg']==-10 and hw['acquireS']==0 and config['calibration']=='full'
    base_ray = np.einsum('ntd,nad->nta',ray,axes)
    power=[]
    offsets=[]
    for ant in hw['antennas']:
        pattern = ant['pattern']
        assert pattern['polarization']=='rhcp' and not ant['codeBiasMm'] and not ant['pcvMm']
        pos=np.array(ant['mountM'])
        offset=np.einsum('nad,a->nd',axes,pos)
        az,off=np.radians([pattern['mountAzDeg'],pattern['mountOffDeg']])
        bore=np.array([np.cos(az)*np.sin(off),np.sin(az)*np.sin(off),np.cos(off)])
        diff=base_ray-pos
        offaxis=deg(unit(diff)@bore)
        txangle=deg(inner(unit(ray-offset[:,None,:]),unit(emitter)))
        eirp=hw['txEirpDbw']+np.interp(txangle,*np.array(hw['txPattern']).T)
        cut=np.array(pattern['samples'])
        gain=np.interp(offaxis,cut[:,2],cut[:,3])
        lam=c/(config['gnss']['carrierMHz']*1e6)
        # Friis budget entirely in linear watts, then convert to dB-Hz.
        watts=10**((eirp+gain-hw['lossDb']-ant['lossDb'])/10)*(lam/(4*np.pi*mag(diff)))**2
        db=10*np.log10(watts/(1.380649e-23*hw['noiseTempK']))
        ok=visible&(txangle<=hw['txLimitDeg'])&(90-offaxis>=ant['maskDeg'])
        for box in hw['boxes']:
            ok &= ~blocked(pos,diff,box)
        power.append(np.where(ok,db,-np.inf))
        offsets.append(offset)
    if not hw['enabled']:
        return np.where(visible,0,-1),None,np.zeros((1,N,3))
    power=np.array(power)
    # All front ends can establish lock in parallel. Maintain per-channel
    # Schmitt triggers and a separate handover memory for each GPS slot.
    choice=np.full((N,len(names)),-1)
    cn=np.zeros_like(choice,dtype=float)
    lock=np.zeros_like(power[:,0],dtype=bool)
    sv=np.arange(len(names))
    for i in range(N):
        lock=power[:,i]>=np.where(lock,hw['trackDbHz'],hw['acquireDbHz'])
        level=np.where(lock,power[:,i],-np.inf)
        strongest=level.argmax(axis=0)
        prior=choice[i-1]
        old=level[prior,sv]
        use_old=(prior>=0)&np.isfinite(old)&(level.max(0)-np.where(np.isfinite(old),old,0)<=hw['switchDb'])
        choice[i]=np.where(use_old,prior,np.where(lock.any(0),strongest,-1))
        cn[i]=level[choice[i],sv]
    return choice,cn,np.array(offsets)

def check_case(case):
    cfg=case['c']
    choice,cn,offsets=reference_link(cfg,body(cfg['pose']))
    # Independent centered spline velocity, instead of the runtime analytic
    # body angular velocity / short-interval axis derivative.
    speeds=CubicSpline(t,offsets,axis=1)(t,1)
    selected_offsets=offsets[np.maximum(choice,0),np.arange(N)[:,None]]
    arrival=p[:,None,:]+selected_offsets
    shifted_tau=tau.copy()
    for _ in range(3):
        shifted=tx(shifted_tau)
        shifted_tau=mag(shifted-arrival)/c
    channel_count=0
    fix_count=0
    maxdiff=np.zeros(7)
    for i,sample in enumerate(case['samples']):
        ids=[names.index(row[0]) for row in sample['observed']]
        selected=np.flatnonzero(choice[i]>=0).tolist()
        assert ids==selected,(cfg['id'],i,ids,selected)
        assert bool(sample['fix'])==(len(ids)>=4),(cfg['id'],i)
        if not ids:
            continue
        channel_count+=len(ids)
        obs=np.array([row[1:] for row in sample['observed']],dtype=float)
        ant=choice[i,ids]
        assert np.array_equal(ant,obs[:,0]),(cfg['id'],i,'antenna selection')
        if cn is not None:
            maxdiff[0]=max(maxdiff[0],np.max(np.abs(cn[i,ids]-obs[:,1])))
        if len(ids)<4:
            continue
        fix_count+=1
        # The emitted time tags fix the broadcast transmitter states in both
        # estimators. Refit the sampled codes and rates via SVD least squares.
        rs,vs=obs[:,6:9],obs[:,9:12]
        offset=offsets[ant,i]
        vel=speeds[ant,i]
        def system(x):
            delta=rs-offset-x[:3]
            G=np.column_stack([-unit(delta),np.ones(len(ids))])
            return G,mag(delta)
        state=np.r_[p[i]+np.array([75,-100,50]),0.]
        for _ in range(4):
            G,ranges=system(state)
            residual=obs[:,2]-ranges-state[-1]
            state+=np.linalg.lstsq(G/obs[:,4,None],residual/obs[:,4],rcond=None)[0]
        G,_=system(state)
        tof=1+inner(-G[:,:3],vs+np.cross([0.,0.,spin],rs))/c
        # Multiply the rate model through by its light-time denominator.
        H=G.copy()
        H[:,3]=tof
        wt=1/(tof*obs[:,5])
        right=obs[:,3]*tof+inner(G[:,:3],vs-vel)
        rate=np.linalg.lstsq(H*wt[:,None],right*wt,rcond=None)[0]
        P=np.linalg.pinv(system(np.r_[p[i],0])[0])
        pdop=np.linalg.norm(P[:3])
        maxdiff[1:]=np.maximum(maxdiff[1:],[
            abs(sample['pdop']-pdop),mag(state[:3]-sample['p']),mag(rate[:3]-sample['v']),
            abs(state[-1]/c-sample['bias'])*1e9,abs(rate[-1]/c-sample['rate'])*1e9,
            np.max(abs(mag(rs-p[i]-offset)-mag(shifted[i,ids]-p[i]-offset)))])
    print(cfg['id'],channel_count,fix_count,' '.join('%.3g'%x for x in maxdiff),flush=True)
    metrics=['cn0DbHz','pdop','positionM','velocityMps','biasNs','driftPpb','transmitRangeM']
    limits=[1e-5,1e-6,1e-4,1e-5,1e-4,1e-5,1e-3]
    for field,error,limit in zip(metrics,maxdiff,limits):
        assert error < limit,(cfg['id'],field,error,limit)
    return dict(id=cfg['id'],matchingEpochs=N,matchingSignals=channel_count,matchingFixes=fix_count,
                maxAbsoluteDifference=dict(zip(metrics,maxdiff.tolist())))

report=[check_case(case) for case in d['cases']]
Path('output/PNT/meridian-reference.json').write_text(json.dumps(report,indent=2),encoding='utf8')
