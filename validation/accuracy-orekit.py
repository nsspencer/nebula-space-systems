"""Independent reference only. This script never reads an application trajectory."""
import json, os, sys
from pathlib import Path
from math import radians, dist
from hashlib import sha256
from datetime import datetime
from importlib.util import spec_from_file_location, module_from_spec

here = Path(__file__).resolve().parent
if sys.platform == "win32" and not os.getenv("JAVA_HOME"):
    vm = next(Path(os.getenv("ProgramFiles")).glob("Java/jdk-*/bin/server/jvm.dll"), None)
    if vm:
        os.environ["JAVA_HOME"] = str(vm.parents[2])
os.environ.setdefault("JAVA_TOOL_OPTIONS", "-Xmx768m -XX:ActiveProcessorCount=2")
spec = spec_from_file_location("support", here/"advanced-orekit.py")
o = module_from_spec(spec)
spec.loader.exec_module(o)
from org.orekit.orbits import CartesianOrbit
from org.orekit.utils import PVCoordinates, LoveNumbers
from org.orekit.forces.gravity import Relativity, SolidTides
from org.hipparchus.geometry.euclidean.threed import Vector3D

policy = here/"inputs/accuracy-policy.json"
cfg = json.loads(policy.read_text())
bus, settings = cfg["spacecraft"], cfg["orekit"]
days = list(map(int,cfg["budget"]))
begin = o.AbsoluteDate(cfg["epoch"],o.UTC)
epoch = int(datetime.fromisoformat(cfg["epoch"].replace("Z","+00:00")).timestamp()*1000)
gcrf = o.FramesFactory.getGCRF()
surface = o.OneAxisEllipsoid(6378137.,1/298.257223563,o.ITRF)
field = o.field(cfg["common"]["gravity"])
matrix = o.JArray(o.JDouble,2)
zero = matrix([[0.]*(i+1) for i in range(5)])
love = LoveNumbers(matrix([[0.],[0.,0.],[.3,.3,.3],[0.]*4,[0.]*5]),zero,zero)
def environment():
    eop, weather = [], []
    arc = o.Constants.ARC_SECONDS_TO_RADIANS
    for i in range(-1,max(days)+3):
        date = begin.shiftedBy(float(i*86400))
        t = epoch+i*86400000
        pole = o.EOP.getPoleCorrection(date)
        eq = o.EQUINOX.getEquinoxNutationCorrection(date)
        cip = o.EOP.getNonRotatinOriginNutationCorrection(date)
        eop.append([t,o.EOP.getUT1MinusUTC(date),pole.getXp()/arc,pole.getYp()/arc,
                    "OBS",eq[0]/arc,eq[1]/arc,cip[0]/arc,cip[1]/arc])
        weather.append([t,o.SW.getDailyFlux(date),o.SW.getAverageFlux(date),o.SW.getAp(date)[0],"OBS"])
        assert eop[-1][1] and weather[-1][1]>0
    return dict(eop=eop,weather=weather)

def pv_to_gcrf(pv):
    # Use a centered derivative as some TEME rotation providers report zero spin.
    position = pv.getPosition()
    def rotate(delta):
        return o.TEME.getStaticTransformTo(gcrf,begin.shiftedBy(delta)).transformPosition(position)
    h = 120.
    rate = Vector3D(1/(12*h),rotate(-2*h),-8/(12*h),rotate(-h),8/(12*h),rotate(h),-1/(12*h),rotate(2*h))
    velocity = o.TEME.getStaticTransformTo(gcrf,begin).transformVector(pv.getVelocity())
    return PVCoordinates(rotate(0.),velocity.add(rate))

def propagate(key,step):
    c=cfg["cases"][key]
    orbit=o.KeplerianOrbit(c["semiMajorAxisKm"]*1000.,float(c["eccentricity"]),radians(c["inclination"]),
        radians(c["argument"]),radians(c["raan"]),radians(c["anomaly"]),o.PositionAngleType.MEAN,o.TEME,begin,o.MU)
    initial=CartesianOrbit(pv_to_gcrf(orbit.getPVCoordinates()),gcrf,begin,o.MU)
    tol=o.NumericalPropagator.tolerances(settings["toleranceM"],initial,o.OrbitType.CARTESIAN)
    solver=o.NumericalPropagator(o.DormandPrince853Integrator(1e-6,float(step),*tol))
    solver.setOrbitType(o.OrbitType.CARTESIAN)
    solver.setInitialState(o.SpacecraftState(initial).withMass(float(bus["massKg"])))
    for force in [o.HolmesFeatherstoneAttractionModel(o.ITRF,field),o.ThirdBodyAttraction(o.SUN),
                  o.ThirdBodyAttraction(o.MOON),Relativity(o.MU),
                  SolidTides(o.ITRF,6378136.3,o.MU,o.TideSystem.TIDE_FREE,love,o.SUN,o.MOON),
                  o.SolarRadiationPressure(149597870700.,4.56e-6,o.SUN,surface,
                     o.IsotropicRadiationSingleCoefficient(bus["srpAreaM2"],bus["cr"]))]:
        solver.addForceModel(force)
    if key in cfg["dragCases"]:
        nrl=o.NRLMSISE00(o.SW,o.SUN,surface,o.UTC).withSwitch(9,1).withLocalSolarTimeMode(o.NRLMSISE00.LocalSolarTimeMode.MEAN)
        solver.addForceModel(o.DragForce(nrl,o.IsotropicDrag(bus["dragAreaM2"],bus["cd"])))
    generator=solver.getEphemerisGenerator()
    solver.propagate(begin.shiftedBy(float(max(days)*86400)))
    ephem=generator.getGeneratedEphemeris()
    def pv(t,frame=gcrf):
        return ephem.getPVCoordinates(begin.shiftedBy(float(t)),frame)
    def x(t):
        return pv(t).getPosition().getX()
    def latest_crossing(t):
        # Most recent negative to positive x crossing in GCRF. No near-pole
        # singularity and no ascending-node ambiguity on the equatorial case.
        hi=t
        while hi>0:
            lo=hi-120
            if x(lo)<=0<x(hi):
                bounds=[lo,hi]
                while hi-lo>1e-7:
                    mid=(lo+hi)/2
                    if x(mid)>0: hi=mid
                    else: lo=mid
                return dict(bounds=bounds,seconds=(lo+hi)/2)
            hi=lo
        raise ValueError("No x crossing in arc")
    return [dict(day=d,gcrf=o.vector(pv(d*86400)),itrf=o.vector(pv(d*86400,o.ITRF)),
                 event=latest_crossing(d*86400) if d else None) for d in [0,*days]]

def sha(file):
    b=file.read_bytes()
    return sha256(b if file.suffix==".zip" else b.replace(b"\r\n",b"\n")).hexdigest()
oracle={"orekit":str(o.FramesFactory.class_.getProtectionDomain().getCodeSource().getLocation()).split("/")[-1],
        "sha256":{f.name:sha(f) for f in [Path(__file__),Path(o.__file__),policy,o.DATA,o.FIELD]},
        "environment":environment(),"runs":{}}
for key in cfg["cases"]:
    print(key,flush=True)
    fine=propagate(key,settings["stepS"])
    coarse=propagate(key,settings["comparisonStepS"])
    for a,b in zip(fine,coarse):
        a["comparisonM"]=dist(a["gcrf"][:3],b["gcrf"][:3])
        if a["event"]:
            a["event"]["comparisonMs"]=1000*(a["event"]["seconds"]-b["event"]["seconds"])
    oracle["runs"][key]=fine
path=Path(sys.argv[1]) if len(sys.argv)>1 else here/"inputs/accuracy-reference.json"
with path.open("x") as out:
    json.dump(oracle,out,allow_nan=False,indent=2)
print(path,flush=True)
