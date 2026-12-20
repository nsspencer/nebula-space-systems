"""Independent Euler + direction-cosine-matrix reference for passive release."""
from pathlib import Path
import json
import numpy as np
from scipy.integrate import solve_ivp
root=Path(__file__).resolve().parents[1]
data=[]
for name,rate,h,bias in [
        ('asymmetric',[12,-3,5],[0,0,0],[0,0,0]),
        ('stored momentum',[3.5,4,-5.7],[.4,-.3,.2],[0,0,0]),
        ('body torque',[-7,12,8],[-.2,.1,.3],[1000,-2000,400])]:
    J=np.array([[8.,.6,-.3],[.6,9.,.8],[-.3,.8,6.]])
    def deriv(t,y):
        w=y[:3]
        R=y[3:].reshape((3,3))
        wx,wy,wz=w
        skew=np.array([[0,-wz,wy],[wz,0,-wx],[-wy,wx,0]])
        return np.r_[np.linalg.solve(J,np.array(bias)*1e-6-np.cross(w,J@w+h)),(R@skew).ravel()]
    y0=np.r_[np.radians(rate),np.eye(3).ravel()]
    run=solve_ivp(deriv,[0,360],y0,t_eval=np.arange(0,361,5),method='DOP853',rtol=1e-13,atol=5e-15)
    assert run.success
    rows=[dict(t=int(t),rate=np.degrees(y[:3]).tolist(),axes=y[3:].reshape(3,3).T.tolist()) for t,y in zip(run.t,run.y.T)]
    data.append(dict(name=name,rate=rate,h=h,bias=bias,rows=rows))
path=root/'validation'/'inputs'/'tumble.json'
path.write_text(json.dumps(data,separators=(',',':'))+'\n',encoding='utf8')
print(len(data),len(data[0]['rows']))
