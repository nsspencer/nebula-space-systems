"""Independent synthetic Sable RF example. Inputs are the saved scenario definitions only."""
import sys
from pathlib import Path
from importlib.metadata import version
import numpy as np
from scipy.constants import Boltzmann as K, speed_of_light as C

from sable_patterns import gain_dbi
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.orbital-cache' / 'sable-tools'))
from linkbudget import calc

def db(w):
    return 10*np.log10(w)

def lin(x):
    return 10**(x/10)

def dot(u,v):
    return np.einsum('...i,...i->...',u,v)

def norm(x):
    return np.sqrt(dot(x,x))

def unit(x):
    return x/norm(x)[...,None]

def rot(M,x):
    return np.einsum('...ij,...j->...i',M,x)

def site_coords(site):
    return np.array([site['latitude'],site['longitude'],site['heightKm']])

def grid_coords(project,stat):
    g, = [a for a in project['lab']['grids'] if a['stat']==stat]
    def axis(a,b):
        return np.linspace(a,b,round((b-a)/g['spacing'])+1)
    llh=np.meshgrid(axis(g['south'],g['north']),axis(g['west'],g['east']),g['heights'],indexing='ij')
    return np.stack(llh,axis=-1).reshape(-1,3)

def ground(llh):
    lat,lon,h=np.moveaxis(np.asarray(llh),-1,0)
    phi,lam=np.deg2rad(lat),np.deg2rad(lon)
    ct,st=np.cos(phi),np.sin(phi)
    vertical=np.stack((ct*np.cos(lam),ct*np.sin(lam),st),axis=-1)
    f=1/298.257223563
    axes2=np.square([6378.137,6378.137,6378.137*(1-f)])
    normal_to_ellipsoid=axes2*vertical
    pos=normal_to_ellipsoid/np.sqrt(dot(vertical,normal_to_ellipsoid))[...,None]
    return pos+h[...,None]*vertical,vertical

def geometry(orbit,t,llh,fast=False):
    """Solve backward from reception. The moving transmitter is on the rotating ellipsoid."""
    t=np.asarray(t)
    r,v,R,D=orbit(t)
    xyz,z=ground(llh)
    s0=rot(R,xyz)
    delay=norm(r-s0)/(C/1000)
    # Coarse grid only: linear motion of the site over < 0.02 s of light time.
    # Use the actual earlier rotation on all sample, map and root comparisons.
    if fast:
        vel=rot(D,xyz)
        s=s0-vel*delay[...,None]
        up=rot(R,z)-rot(D,z)*delay[...,None]
    else:
        for _ in range(2):
            R,D=orbit.map(t-delay)
            s=rot(R,xyz)
            delay=norm(r-s)/(C/1000)
        up,vel=rot(R,z),rot(D,xyz)
    rho=r-s
    distance=norm(rho)
    ray=rho/distance[...,None]
    # Project into local east/north/up and flight/negative normal/nadir frames.
    radial=unit(r)
    normal=unit(np.cross(r,v))
    along=np.cross(normal,radial)
    sine=dot(ray,up)
    theta=np.rad2deg(np.arccos(np.clip(sine,-1,1)))
    az=np.rad2deg(np.arctan2(dot(ray,normal),-dot(ray,along)))
    off=np.rad2deg(np.arccos(np.clip(dot(ray,radial),-1,1)))
    return dict(rangeKm=distance,radialKmS=dot(v-vel,ray),delayS=distance/(C/1000),
                elevation=90-theta,txOff=theta,rxAz=az,rxOff=off)

class Channel:
    """Evaluate the authored, single-carrier passive channel in SI units."""
    def __init__(self,project,site,orbit):
        self.orbit=orbit
        self.llh=site_coords(site)
        self.label=site['label']
        nodes={n['id']:n for n in project['lab']['nodes']}
        link,=[n for n in nodes.values() if n['op']=='downlinkRate' and
               n['refs']['satellite']=='point:'+site['id']]
        self.p=p={**link['downlink'],**link['params']}
        def antenna(role):
            a=nodes[link['refs'][role+'Antenna']]
            return {**a['antenna'],**a['params']}
        self.tx,self.rx=antenna('tx'),antenna('rx')
        assert p['service']=='passive' and p['clock']=='receive' and p['transmitter']=='output'
        assert p['noiseModel']=='figure' and p['rainRate']==0 and not p['environment'] and not p['signals']
        assert self.tx['polarization']==self.rx['polarization']=='rhcp'
        self.freq=p['frequencyMHz']*1e6
        freqs,gas,sky=np.transpose(p['atmosphere'])
        self.loss=p['zenithDb']+np.interp(p['frequencyMHz'],freqs,gas)
        self.ta=p['noiseK']+np.interp(p['frequencyMHz'],freqs,sky)
        # Refer the cascade to the antenna, then translate the result to the receiver.
        L=lin(p['rxLossDb'])
        te=290*(lin(p['noiseFigureDb'])-1)
        self.temp=(self.ta+(L-1)*p['feederK']+L*te)/L
        self.bw=p['bandwidthMHz']*1e6
        self.noise=K*self.temp*self.bw
        self.disturbance=self.noise+lin(p['interferenceDbw'])
        self.limit=max(lin(p['sensitivityDbw']),self.disturbance*lin(p['minSnrDb']))

    def budget(self,t,llh=None,coarse=False):
        p=self.p
        g=geometry(self.orbit,t,self.llh if llh is None else llh,coarse)
        freq=self.freq
        shift=-g['radialKmS']*(1000*freq/C)
        tx=gain_dbi(self.tx,freq/1e6,0,g['txOff'])
        rx=gain_dbi(self.rx,(freq+shift)/1e6,g['rxAz'],g['rxOff'])
        atm=self.loss/np.maximum(0.1,np.sin(np.deg2rad(g['elevation'])))
        radiated=p['txPowerW']*lin(tx-p['txLossDb'])
        area=(C/freq)**2*lin(rx)/(4*np.pi)
        flux=radiated/(4*np.pi*(g['rangeKm']*1000)**2)
        terminal=flux*area/lin(atm+p['lossesDb'])
        width=p['signalWidthMHz']*1e6
        offsets=freq-p['rxMHz']*1e6+shift
        hi=np.minimum(self.bw/2,offsets+width/2)
        lo=np.maximum(-self.bw/2,offsets-width/2)
        fraction=np.maximum(0,hi-lo)/width
        carrier=terminal*fraction/lin(p['rxLossDb'])
        assert np.all(fraction>0), 'Unexpected out-of-band sample in Sable'
        power=carrier+self.disturbance
        spare=p['overloadDbw']-db(power)
        margin=np.minimum(db(carrier/self.limit),spare)
        score=np.minimum(margin,g['elevation']-p['minElevation'])
        if coarse:
            return score
        return dict(**g,dopplerHz=shift,txGainDbi=tx,rxGainDbi=rx,clearDb=atm,
                    freeSpaceDb=db((4*np.pi*g['rangeKm']*1000/(C/freq))**2),
                    eirpDbw=db(radiated),powerDbw=db(terminal),noiseK=self.temp,noiseDbw=db(self.noise),
                    gainToTempDbK=db(lin(rx-p['rxLossDb'])/self.temp),passbandDbw=db(carrier),
                    snrDb=db(carrier/self.noise),sinrDb=db(carrier/self.disturbance),
                    totalInputDbw=db(power),sensitivityDbw=db(self.limit),outputDbw=db(carrier)+p['gainDb'],
                    cn0=db(carrier/(K*self.temp)),cin0=db(carrier*self.bw/self.disturbance),
                    overloadDb=spare,marginDb=margin,score=score)

    def external_check(self,b):
        """Third-party link-budget calculation, independently checked against SI power."""
        p=self.p
        e=calc.noise_fig_to_noise_temp(p['noiseFigureDb'])
        T=calc.rx_sys_noise_temp(self.ta,e,p['rxLossDb'],p['feederK'])
        noise=calc.noise_power(db(T),self.bw)
        k_offset=calc.noise_power(0,1)-db(K)
        err=[]
        for i in np.where(b['elevation']>=0)[0]:
            eirp=calc.eirp(db(p['txPowerW'])-p['txLossDb'],b['txGainDbi'][i])
            fs=calc.path_loss(b['rangeKm'][i]*1e3,self.freq)
            signal=calc.rx_power(eirp,fs,b['rxGainDbi'][i],b['clearDb'][i]+p['lossesDb'],0,p['rxLossDb'])
            ci=signal-p['interferenceDbw']
            def ratio(n):
                return calc.cnir(calc.cnr(signal,n),ci)
            err.append([eirp-b['eirpDbw'][i],fs-b['freeSpaceDb'][i],signal-b['passbandDbw'][i],
                        ratio(noise)-b['sinrDb'][i],ratio(noise-k_offset)-b['sinrDb'][i]])
        values=dict(zip(['eirpDb','freeSpaceDb','signalDb','rawSinrDb','siSinrDb'],np.max(np.abs(err),axis=0)))
        return dict(version=version('link-budget'),n=len(err),constantOffsetDb=k_offset,noiseErrorK=abs(T-self.temp),**values)

def windows(channel,t,budget,key):
    from scipy.optimize import brentq
    v=budget[key]
    transitions=np.flatnonzero(np.diff(v>=0))
    assert len(transitions)==2 and v[0]<0 and v[-1]<0
    return [brentq(lambda x:channel.budget(x)[key],t[i],t[i+1],xtol=1e-9) for i in transitions]

def durations(channel,sites,tmax,step=.5):
    """Independently bracket crossings, recovering grazing peaks between samples."""
    ts=np.arange(0,tmax+step/2,step)
    # Chunk by time to bound memory. No JS samples or JS event boundaries used.
    scores=np.concatenate([channel.budget(t[:,None],sites[None,:,:],True)
                           for t in np.array_split(ts, max(1,len(ts)//40))])
    assert (scores[[0,-1]]<0).all()
    it,idx=np.nonzero((scores[1:]>=0)!=(scores[:-1]>=0))
    a,b=ts[it],ts[it+1]
    up=scores[it,idx]<0
    # Unresolved negative local maxima within 0.1 dB of the threshold.
    mid=scores[1:-1]
    k,j=np.nonzero((mid>=scores[:-2]) & (mid>scores[2:]) & (mid<0) & (mid>-.1))
    from scipy.optimize import minimize_scalar
    for row,col in zip(k,j):
        result=minimize_scalar(lambda t:-channel.budget(t,sites[col])['score'],
                               bounds=(ts[row],ts[row+2]),method='bounded')
        if result.fun<0:
            a=np.r_[a,ts[row],result.x]
            b=np.r_[b,result.x,ts[row+2]]
            idx=np.r_[idx,col,col]
            up=np.r_[up,True,False]
    for _ in range(24):
        m=(a+b)/2
        high=(channel.budget(m,sites[idx])['score']>=0)==up
        b=np.where(high,m,b)
        a=np.where(high,a,m)
    result=np.bincount(idx,weights=np.where(up,-1,1)*(a+b)/2,minlength=len(sites))
    assert np.min(result)>=0
    return result
