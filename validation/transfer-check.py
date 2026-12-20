"""Independent integration and event checks for a two-burn Studio example."""
from pathlib import Path
import sys
from math import sqrt, sin, cos, radians
import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import brentq

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from orbital_field import Studio, utc

epoch = utc("2026-02-10T17:00:00Z")
stop = 21600
mu, radius = 398600.4418, 6378.137
a, b = radius + 550, radius + 900
elevation, east = 10, 15


def integrate(t0, state, event=None):
    def rates(t, y):
        return np.r_[y[3:], -mu*y[:3]/np.linalg.norm(y[:3])**3]
    result = solve_ivp(rates, (t0, stop), state, method="DOP853", dense_output=True,
                       rtol=3e-13, atol=1e-12, events=event)
    assert result.success
    return result


def reference(transfer):
    speed = sqrt(2*mu*b/(a*(a+b))) if transfer else sqrt(mu/a)
    y = [a, 0, 0, 0, speed, 0]
    if not transfer:
        return integrate(0, y).sol
    def apogee(t, state):
        return np.dot(state[:3],state[3:])
    apogee.terminal, apogee.direction = True, -1
    up = integrate(0, y, apogee)
    transition = up.t_events[0][0]
    y = up.sol(transition)
    assert abs(np.linalg.norm(y[:3]) - b) < 1e-6
    y[3:] *= sqrt(mu/b) / np.linalg.norm(y[3:])
    high = integrate(transition, y)
    return lambda t: up.sol(t) if t < transition else high.sol(t)


def basis(t):
    days = (epoch/1000 + t)/86400 - 10957.5
    c = days/36525
    theta = radians((280.46061837 + 360.98564736629*days + .000387933*c*c - c**3/38710000) % 360)
    return np.array([[cos(theta), sin(theta), 0], [-sin(theta), cos(theta), 0], [0, 0, 1]])


def check(app, transfer):
    options = {}
    if transfer:
        options["sequence"] = dict(massKg=100, propellantKg=20, ispSeconds=310, segments=[
            dict(type="transfer", altitudeKm=900), dict(type="coast", stop="apogee"), dict(type="circularize")])
    rec = app.vehicle("ideal", name="Example", id="3000000056", epoch=epoch, perigeeKm=550,
                      inclination=0, raan=0, anomaly=0, propagator="two-body", **options)
    app.create(name="Validation", records=[rec], start=epoch, end=epoch+1000*stop,
               targets=[dict(label="Equator", id="site", latitude=0, longitude=east)])
    state = reference(transfer)
    up = np.array([cos(radians(east)), sin(radians(east)), 0])
    def margin(t):
        rel = basis(t) @ state(t)[:3] - radius*up
        return rel @ up/np.linalg.norm(rel) - sin(radians(elevation))

    edges = [brentq(margin,t,t+10) for t in range(0,stop,10) if margin(t)*margin(t+10)<0]
    if margin(0)>0:
        edges.insert(0,0)
    if margin(stop)>0:
        edges.append(stop)
    passes = app.access(rec[0],"site",min_elevation=elevation)["access"]
    coverage = app.study({"settings":{"mask":elevation}})["report"]["result"]["targets"][0]
    errors = []
    for windows in [passes, coverage["intervals"]]:
        observed = [(w[k]-epoch)/1000 for w in windows for k in ("start","end")]
        assert len(observed)==len(edges) and edges
        errors.extend(abs(x-y) for x,y in zip(observed,edges))
    pos = []
    for t in range(0,stop+1,300):
        actual = app.state(rec[0],epoch+t*1000)
        xyz = [actual["ecef"]["position"][k] for k in "xyz"]
        pos.append(np.linalg.norm(xyz-basis(t)@state(t)[:3])*1000)
    print("Transfer" if transfer else "No maneuver",len(passes),"contacts",coverage["contactMs"]/1000,
          "s, max ECEF difference",max(pos),"m, boundary difference",max(errors)*1000,"ms")
    assert max(errors)<.004 and max(pos)<1
    return coverage["contactMs"]


if __name__ == "__main__":
    with Studio() as studio:
        assert check(studio, False) != check(studio, True)
