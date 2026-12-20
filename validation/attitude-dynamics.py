"""Rebuild the browser's offline coefficients and independent test vectors."""
from pathlib import Path
import json, os, sys
import numpy as np
from scipy.integrate import solve_ivp
root=Path(__file__).resolve().parents[1]
cache=root/'.orbital-cache/radiation'
os.environ['SPACEPY']=str(cache)
sys.path.insert(0,str(cache/'py'))
sys.path.insert(0,str(root/'.orbital-cache/attitude-ref'))
import ppigrf
from datetime import datetime
import spacepy.time as st
import spacepy.coordinates as sc
import spacepy.irbempy as ib

source=cache/'py/spacepy/data/igrf14coeffs.txt'
rows=[v.split() for v in source.read_text().splitlines()[4:] if v.strip()]
assert len(rows)==195
assert all(len(row)==30 for row in rows)
data='const coefficients=[\n'+',\n'.join(json.dumps(list(map(float,row[3:])),separators=(',',':')) for row in rows)+'\n];\n'
module=root/'public/igrf14.mjs'
module.write_text(module.read_text(encoding='utf8').split('const coefficients=')[0]+data,encoding='utf8')

# In GEO cartesian coordinates IRBEM uses 6371.2 km per Earth radius.
field=[]
xyz=np.array([[1.1,0,0],[0,1.01,0],[-.1,.05,1.07],[.001,-.01,-1.08],
              [-1.1,.7,-.25],[.8,-.6,.55],[1.5,2.8,.4],[6.6,.12,.07]])
for year in [2000,2015,2020,2025,2027]:
    times=st.Ticktock([f'{year}-01-01T00:00:00']*len(xyz),'ISO')
    coords=sc.Coords(xyz,'GEO','car',use_irbem=True)
    ref=ib.get_Bfield(times,coords,extMag='0',options=[1,1,0,0,0])
    radii=np.linalg.norm(xyz,axis=1)
    theta=np.arccos(xyz[:,2]/radii)
    phi=np.arctan2(xyz[:,1],xyz[:,0])
    def independent(n,when=datetime(year,1,1)):
        a,b,c=ppigrf.igrf_gc(radii*6371.2,np.rad2deg(theta),np.rad2deg(phi),when,max_degree=n)
        plane=a*np.sin(theta)+b*np.cos(theta)
        return np.array([plane*np.cos(phi)-c*np.sin(phi),plane*np.sin(phi)+c*np.cos(phi),a*np.cos(theta)-b*np.sin(theta)])[:,0,:].T
    # ppigrf uses elapsed days between model epochs. Also evaluate at the
    # corresponding fractional-year parameter for a matched comparison.
    base=datetime(year//5*5,1,1)
    stamp=base+(datetime(base.year+5,1,1)-base)*((year-base.year)/5)
    for r,B,full,low,matched in zip(xyz,ref['Bvec'],independent(13),independent(10),independent(13,stamp)):
        field.append(dict(year=year,xyz=(r*6371.2).tolist(),irbem=B.tolist(),nT=full.tolist(),degree10=low.tolist(),matched=matched.tolist()))

# Independently solve Euler's angular-velocity equation. Browser propagates
# angular momentum in inertial coordinates and reconstructs the body rate.
J=np.array([[8,.65,-.8],[.65,9,.4],[-.8,.4,6]])
w0=np.deg2rad([1.2,-.4,1.6])
def derivative(t,w):
    return np.linalg.solve(J,-np.cross(w,J@w))
ts=np.arange(0,241,10)
truth=solve_ivp(derivative,(0,240),w0,method='DOP853',rtol=2e-13,atol=1e-15,t_eval=ts)
assert truth.success
data={'field':field,'inertia':J.tolist(),'spin':[dict(seconds=int(t),rate=np.rad2deg(w).tolist()) for t,w in zip(ts,truth.y.T)]}
(root/'validation/inputs/attitude-dynamics.json').write_text(json.dumps(data,indent=1,allow_nan=False)+'\n')
