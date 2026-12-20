"""Offline independent geometry checks. Save the reference for dependency-free JS tests."""
import itertools, json, math
from pathlib import Path
import numpy as np
import scipy
from scipy.optimize import minimize, minimize_scalar
from scipy.spatial.transform import Rotation
from scipy.spatial import ConvexHull
from scipy.integrate import quad

root = Path(__file__).resolve().parents[1]
rng = np.random.default_rng(6104)
def minimum_area(dim,area,tilt):
    # Project all physical corners. The panel edge is parallel to body Y.
    # An optimum can be sought on the great circles parallel to each face.
    corners=np.asarray(list(itertools.product([-.5,.5],repeat=3)))*np.array(dim)
    panel=Rotation.from_euler('y',tilt,degrees=True).apply(
        np.asarray([[i,j,0] for i,j in itertools.product([-.5,.5],repeat=2)])*math.sqrt(area))
    def projection(phi,frame):
        e,f,g=frame
        plane=np.array([g,math.cos(phi)*e+math.sin(phi)*f])
        return sum(ConvexHull(shape@plane.T).volume if np.linalg.matrix_rank(shape@plane.T,tol=1e-13)==2 else 0.
                   for shape in (corners,panel))
    angles=np.linspace(0,math.pi,61)
    best=math.inf
    for frame in [np.roll(np.eye(3),k,axis=0) for k in range(3)]+[Rotation.from_euler('y',tilt,degrees=True).as_matrix().T]:
        values=[projection(a,frame) for a in angles]
        best=min(best,min(values))
        for k in range(60):
            if values[k]<=values[k-1 if k else 59] and values[k]<=values[k+1]:
                fit=minimize_scalar(projection,args=(frame,),method='bounded',
                   bounds=(angles[k]-.06,angles[k]+.06),options={'xatol':1e-13})
                best=min(best,fit.fun)
    return best

def exposure(normal,radial,alt):
    # Integrate a Lambertian disk by azimuth and polar angle, including the horizon clip.
    z=-normal@radial
    h=math.sqrt(max(0.,1.-z*z))
    def integrand(a):
        v,w=z*math.cos(a),h*math.sin(a)
        arc=math.acos(float(np.clip(-v/max(w,1e-18),-1.,1.)))
        return 2*(arc*v+w*math.sin(arc))*math.sin(a)/math.pi
    return quad(integrand,0,math.asin(6378.137/(6378.137+alt)),epsabs=1e-11,epsrel=1e-10)[0]

def thermal(radial,sun,hinge,mincos,limit):
    # Rotate the complete bus by three free rotation-vector components.
    # Maximize the radiator's radial projection subject to both inequalities.
    z=np.array([0.,0.,1.])
    panel=Rotation.from_euler('y',hinge,degrees=True).apply(-z)
    def cost(x): return -(Rotation.from_rotvec(x).apply(z)@radial)
    def constraints(x):
        a,b=Rotation.from_rotvec(x).apply([z,panel])
        return np.array([math.cos(math.radians(limit))-a@sun,b@sun-mincos])
    candidates=[]
    for _ in range(12):
        sol=minimize(cost,Rotation.random(random_state=rng).as_rotvec(),method='SLSQP',
            constraints={'type':'ineq','fun':constraints},options={'ftol':1e-12,'maxiter':150})
        if sol.success and min(constraints(sol.x))>=-2e-10:candidates.append(sol)
    best=min(candidates,key=lambda s:s.fun)
    return Rotation.from_rotvec(best.x).apply(z)
def vector():
    v=rng.normal(size=3)
    return v/np.linalg.norm(v)
rows=[]
for tilt in [0,10,-30,52,75,-65,15,-8,25,-33,37,42]:
    size=rng.uniform(.3,3,size=3)
    area=float(rng.uniform(.25,6))
    alt=float(rng.uniform(300,35000))
    sun,radial=vector(),vector()
    keep=float(rng.uniform(90,134))
    floor=float(rng.uniform(.05,.72))
    normal=thermal(radial,sun,tilt,floor,keep)
    rows.append(dict(tilt=tilt,size=size.tolist(),area=area,alt=alt,sun=sun.tolist(),radial=radial.tolist(),
       keep=keep,floor=floor,projection=float(normal@radial),earth=exposure(normal,radial,alt),
       drag=minimum_area(size,area,tilt)))
out=root/'validation'/'inputs'/'engineering-pointing.json'
out.write_text(json.dumps(dict(scipy=scipy.__version__,rows=rows),indent=2)+'\n',encoding='utf8')
print(out,len(rows),scipy.__version__)
