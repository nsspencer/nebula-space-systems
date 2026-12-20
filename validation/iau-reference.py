"""Reference state vectors using the compiled ERFA library. Offline, pyerfa==2.0.1.5 and numpy."""
import datetime as dt
import json
import pathlib
import sys
import numpy as np
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'.orbital-cache'/'frame-erfa'))
import erfa

A = np.pi/648000
DAY = 86400
P = np.array([34567.8, -13702.6134, 21345.7])
V = np.array([1.47, 2.81, -.672])
epochs = ['1990-10-19T04:48:56.319','2000-01-01T11:58:55.816','2016-12-31T23:48:00.012',
          '2017-01-01T00:15:28.000','2024-03-20T12:35:49.237','2026-12-15T12:01:07.405']
bias = erfa.bp00(2451545.,0.)[0]
def reference(s):
    stamp = dt.datetime.fromisoformat(s).replace(tzinfo=dt.timezone.utc)
    midnight = stamp.replace(hour=0,minute=0,second=0,microsecond=0)
    t0 = int(midnight.timestamp()*1000)
    t = round(stamp.timestamp()*1000)
    date = erfa.cal2jd(stamp.year,stamp.month,stamp.day)
    jd = date[0]+date[1]
    tai = float(erfa.dat(stamp.year,stamp.month,stamp.day,0.0))
    eop = [[t0,-.1834,.1324,.3412,'OBS',-.109,-.009,.000378,-.000162],
           [t0+DAY*1000,-.1821,.1301,.3434,'OBS',-.11,-.008,.000495,-.000126]]
    def matrices(delta):
        utc = ((t-t0)/1000+delta)/DAY
        tt = (jd,utc+(tai+32.184)/DAY)
        lerp=lambda i: eop[0][i]+utc*(eop[1][i]-eop[0][i])
        dut1,xp,yp,dx,dy = [lerp(i) for i in [1,2,3,7,8]]
        ut=(jd,utc+dut1/DAY)
        eq = erfa.eqeq94(*tt) if s>='1997-02-27' else erfa.nut80(*tt)[0]*np.cos(erfa.obl80(*tt))
        eme=erfa.rz(eq,erfa.pnm80(*tt))
        gcrf=eme@bias
        x,y,cio=erfa.xys06a(*tt)
        polar=erfa.pom00(xp*A,yp*A,erfa.sp00(*tt))
        cirs=erfa.c2ixys(x+dx*A,y+dy*A,cio)
        itrf=erfa.c2tcio(cirs,erfa.era00(*ut),polar)
        return np.asarray([eme,gcrf,itrf@gcrf.T,erfa.c2t06a(*tt,jd,utc,0.,0.)@gcrf.T,itrf])
    # Five point derivative of the complete matrix including pole motion.
    rate=(matrices(-10.)-8*matrices(-5.)+8*matrices(5.)-matrices(10.))/60.
    m=matrices(0.)
    refs=np.column_stack((m@P,m@V+rate@P))
    return dict(time=t, eop=eop, states=dict(zip(['eme','gcrf','itrf','nominal','combined'],refs.tolist())))
output=dict(source='ERFA '+erfa.version.erfa_version, state=[*P,*V], cases=list(map(reference,epochs)))
(ROOT/'validation'/'inputs'/'iau-frames.json').write_text(json.dumps(output,indent=2)+'\n',encoding='utf-8',newline='\n')
