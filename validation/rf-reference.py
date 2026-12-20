"""Independent, synthetic civil RF calibration pass. Python standard library only.

Writes inputs and numerical reference together. No application files or recorded
satellite states are read. Times are receive epochs relative to the scenario.
"""
import cmath
import datetime
import json
import math as m
from pathlib import Path

C = 299792458.0
K = 1.380649e-23
R = 6378137.0
R_ORBIT = R + 550000
GRAVITY = 3.986004418e14
RATE = m.sqrt(GRAVITY / R_ORBIT**3)
EPOCH = datetime.datetime(2026, 3, 20, 12, tzinfo=datetime.timezone.utc)
UTC0 = round(EPOCH.timestamp()*1000)
END = 1200
INCLINATION = m.radians(55)
MID = 600
MHZ = 1000000.0
CARRIER = 2200*MHZ
BAND = 68000.0
WIDTH = 32000.0
RX_FREQ = CARRIER + 3000
SPIN = 7.292115e-5

def gmst(seconds):
    # Evaluate in days since J2000 without converting a large floating-point JD.
    days = (EPOCH - datetime.datetime(2000, 1, 1, 12, tzinfo=datetime.timezone.utc)).days + seconds / 86400
    centuries = days/36525
    angle = 280.46061837 + 360.98564736629*days + 0.000387933*centuries**2 - centuries**3/38710000
    return m.radians(angle%360)

NODE = gmst(MID)
LAT = m.radians(3)
LON = m.radians(.8)
HEIGHT = 250
CRAFT = dict(id='3000000062', name='Calibration 1', kind='ideal', epoch=UTC0, perigeeKm=550,
             inclination=55, raan=m.degrees(NODE), anomaly=(-m.degrees(MID*RATE))%360)
SITE = dict(id='lab', label='Synthetic station', latitude=3, longitude=.8, heightKm=.25)
TX = dict(model='parabolic', diameterM=.42, efficiency=.62, law='track', polarization='linear', tiltDeg=15)
RX = dict(model='array', rows=2, columns=3, spacingX=.23, spacingY=.25, law='local', elementDbi=4,
          frequencyMHz=2200, exponent=1, efficiency=.7, steerAzDeg=35, steerOffDeg=12, polarization='linear', tiltDeg=40)
PROFILE = dict(service='passive', clock='receive', frequencyMHz=CARRIER/MHZ, rxMHz=RX_FREQ/MHZ,
               bandwidthMHz=BAND/MHZ, signalWidthMHz=WIDTH/MHZ, minElevation=5,
               txAntenna=TX, rxAntenna=RX, txLossDb=2, rxLossDb=1.3, transmitter='amplifier',
               txPowerW=.04, txGainDb=16, txSatDbw=4, gainDb=24, xpdDb=20,
               noiseModel='figure', noiseFigureDb=1.7, noiseK=191, feederK=300,
               minSnrDb=6.5, sensitivityDbw=-161, overloadDbw=-100, interferenceDbw=-165,
               lossesDb=.9, zenithDb=.15, rainRate=0, atmosphere=[[2100,.03,14],[2300,.07,26]],
               signals=[
                   dict(name='Edge overlap',frequencyMHz=(RX_FREQ+BAND/2)/MHZ,widthMHz=.01,powerDbw=-164),
                   dict(name='Short bench signal',frequencyMHz=2200,widthMHz=.01,powerDbw=-108,
                        start=UTC0+627152,end=UTC0+627272),
                   dict(name='Unrelated band',frequencyMHz=2220,widthMHz=.32,powerDbw=-60)],
               stepSeconds=2)


def dot(a,b):
    return sum(x*y for x,y in zip(a,b))


def geometry(t):
    # The two columns span the orbital plane in inertial coordinates.
    p = (m.cos(NODE),m.sin(NODE),0)
    q = (-m.sin(NODE)*m.cos(INCLINATION),m.cos(NODE)*m.cos(INCLINATION),m.sin(INCLINATION))
    normal = (m.sin(NODE)*m.sin(INCLINATION),-m.cos(NODE)*m.sin(INCLINATION),m.cos(INCLINATION))
    phase = RATE*(t-MID)
    radial = [m.cos(phase)*x+m.sin(phase)*y for x,y in zip(p,q)]
    tangent = [m.cos(phase)*y-m.sin(phase)*x for x,y in zip(p,q)]
    satellite = [R_ORBIT*x for x in radial]
    flattening = 1/298.257223563
    e2 = flattening*(2-flattening)
    N = R/m.sqrt(1-e2*m.sin(LAT)**2)
    # Solve for the earlier station position at signal transmission.
    delay=0
    for _ in range(8):
        theta = gmst(t-delay)+LON
        zenith = (m.cos(LAT)*m.cos(theta),m.cos(LAT)*m.sin(theta),m.sin(LAT))
        site = [(N+HEIGHT)*zenith[0],(N+HEIGHT)*zenith[1],(N*(1-e2)+HEIGHT)*zenith[2]]
        distance = m.dist(site,satellite)
        delay = distance/C
    ray = [(x-y)/distance for x,y in zip(satellite,site)]
    ground_v = (-SPIN*site[1],SPIN*site[0],0)
    range_rate = R_ORBIT*RATE*dot(tangent,ray)-dot(ground_v,ray)
    # Incoming unit vector in the receive array frame.
    uvw = (-dot(ray,tangent),dot(ray,normal),dot(ray,radial))
    return distance,range_rate,dot(ray,zenith),uvw


def gain_antenna(uvw,f):
    # Evaluate each element phasor rather than a closed-form array factor.
    u,v,w = uvw
    aim = m.sin(m.radians(12))
    dx = .23*(f/CARRIER*u-aim*m.cos(m.radians(35)))
    dy = .25*(f/CARRIER*v-aim*m.sin(m.radians(35)))
    amplitude = sum(cmath.exp(2j*m.pi*(column*dx+row*dy)) for row in range(2) for column in range(3))
    return power(4)*.7*w*abs(amplitude)**2/6


def power(d):
    return 10**(d/10)


def db(w):
    return 10*m.log10(w)


def reading(t,detuned=False):
    distance,rate,sine,uvw = geometry(t)
    frequency = CARRIER*(1-rate/C)
    # Propagate radiated power density to the antenna effective area.
    tx = min(power(4),.04*power(16))
    wavelength = C/CARRIER
    tx_gain = .62*(m.pi*.42/wavelength)**2
    eirp = tx*tx_gain/power(2)
    loss = .20/max(.1,sine)
    mismatch = m.cos(m.radians(25))**2 + .01*m.sin(m.radians(25))**2
    gain = gain_antenna(uvw,frequency)
    flux = eirp/(4*m.pi*distance**2)
    area = gain*wavelength**2/(4*m.pi)
    incoming = flux*area*mismatch/power(.9+loss)
    feeder = 1/power(1.3)
    amplifier_k = 290*(power(1.7)-1)
    temperature = (191+20)*feeder + (1-feeder)*300 + amplifier_k
    noise = K*temperature*BAND
    center = RX_FREQ + (MHZ if detuned else 0)
    # Integrate piecewise-constant signal densities over the ideal passband.
    intervals = []
    signal = (frequency-WIDTH/2,frequency+WIDTH/2,incoming/WIDTH)
    if sine>=0:
        intervals.append(signal)
    if not detuned:
        edge = RX_FREQ+BAND/2
        intervals.append((edge-5000,edge+5000,power(-164)/10000))
        if 627.152<=t<627.272:
            intervals.append((CARRIER-5000,CARRIER+5000,power(-108)/10000))
    def integrate(rect,lo,hi):
        a,b,psd = rect
        return feeder*psd*max(0,min(b,hi)-max(a,lo))
    left,right = center-BAND/2,center+BAND/2
    desired = integrate(signal,left,right) if sine>=0 else 0
    interference = power(-165)+sum(integrate(i,left,right) for i in intervals if i is not signal)
    total = noise+interference+desired
    threshold = max(power(-161),power(6.5)*(noise+interference))
    allowed = sine>=m.sin(m.radians(5)) and desired>=threshold and total<=power(-100)
    return dict(rangeKm=distance/1000,delayS=distance/C,radialKmS=rate/1000,elevation=m.degrees(m.asin(sine)),
                dopplerHz=frequency-CARRIER,freeSpaceDb=db((4*m.pi*distance/wavelength)**2),clearDb=loss,
                txGainDbi=db(tx_gain),rxGainDbi=db(gain),polarizationDb=-db(mismatch),txDbw=db(tx),backoffDb=4-db(tx),
                eirpDbw=db(eirp),powerDbw=db(incoming),noiseK=temperature,noiseDbw=db(noise),
                gainToTempDbK=db(gain*feeder/temperature),cn0=db(incoming*feeder*BAND/noise),
                cin0=db(incoming*feeder*BAND/(noise+interference)),
                passbandDbw=db(desired) if desired else None,totalInterferenceDbw=db(interference),
                totalInputDbw=db(total),outputDbw=db(desired*power(24)) if desired else None,
                sensitivityDbw=db(threshold),overloadDb=-100-db(total),
                snrDb=db(desired/noise) if desired else None,sinrDb=db(desired/(noise+interference)) if desired else None,
                marginDb=min(db(desired/threshold),-100-db(total)) if desired else None,qualified=int(allowed),active=sine>=0,
                # Store linear-bin reference levels at 4.25 kHz RBW.
                binsDbw=[db((noise+power(-165))/16 + sum(integrate(i,left+j*4250,left+(j+1)*4250)
                                                           for i in intervals)) for j in range(16)])


def windows(gate):
    # A coarse scan plus both sides of every authored discontinuity.
    times = sorted([*range(END+1),627.15,627.153,627.271,627.274])
    edges=[]
    for a,b in zip(times,times[1:]):
        initial=gate(a)
        if initial==gate(b):
            continue
        while b-a>1e-8:
            middle=(a+b)/2
            if gate(middle)==initial:
                a=middle
            else:
                b=middle
        edges.append(1000*(a+b)/2)
    assert len(edges)%2==0 and not gate(0) and not gate(END)
    return list(zip(edges[::2],edges[1::2]))


if __name__=='__main__':
    visible=windows(lambda t:geometry(t)[2]>=0)
    valid=windows(lambda t:reading(t)['qualified'])
    points = [0,225,300,390,462,505,540,600,627.15,627.18,627.272,652,687,710,777,840,940,1050,1200]
    data=dict(epoch=UTC0,end=UTC0+END*1000,station=SITE,craft=CRAFT,profile=PROFILE,
              lineOfSight=visible,qualified=valid,samples=[dict(ms=round(t*1000),**reading(t)) for t in points],
              detuned=dict(ms=652000,**reading(652,True)))
    dest=Path(__file__).with_suffix('.json')
    dest.write_text(json.dumps(data,indent=2,allow_nan=False)+'\n',encoding='utf8')
    print('Visibility',visible,'Receiver qualification',valid)
    for r in data['samples']:
        print(r['ms'],round(r['elevation'],3),round(r['dopplerHz']),r['marginDb'],r['qualified'])
