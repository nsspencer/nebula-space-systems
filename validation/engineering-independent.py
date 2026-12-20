"""Offline independent checks of the synthetic Meridian engineering campaign.

Run node validation/engineering-fixtures.mjs first. Inputs include the simulated
command/measurement ledger. Neither production modules nor outputs from this
script are loaded by the browser.
"""
from collections import defaultdict
from pathlib import Path
import hashlib
import json

import numpy as np
import scipy
from scipy.integrate import solve_ivp
from scipy.spatial.transform import Rotation

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / '.orbital-cache/engineering/validation/integrated.json'
MU = 398600.4418e9
R = 6378137.0


def trajectory(inp, m, a, endpoint):
    """Propagate an absolute two-body state, independently of Studio's deviation equations."""
    rec = inp['context']['record']
    assert rec[4] == 0 and rec[16]['propagator'] == 'two-body'
    radius = (MU / (2*np.pi * rec[3]/86400)**2)**(1/3)
    rate = (MU/radius**3)**.5
    initial = np.deg2rad(rec[8]) + rate*(inp['context']['epoch']-rec[2])/1000
    rotation = Rotation.from_euler('ZXZ', [rec[6], rec[5], rec[7]], degrees=True)

    def circular(times):
        u = initial + rate*times
        r = np.column_stack([np.cos(u), np.sin(u), np.zeros_like(u)]) * radius
        v = np.column_stack([-np.sin(u), np.cos(u), np.zeros_like(u)]) * (radius*rate)
        return np.column_stack([rotation.apply(r), rotation.apply(v)])

    t = np.r_[a('tS'), m['durationS']]
    ref = circular(t)
    y = np.zeros_like(ref)
    y[0] = ref[0]
    steps = np.nonzero(a('thrustN') > 0)[0]
    burns = inp['operations']['burns']
    breaks = np.unique(np.r_[0, steps, steps+1, t.size-1])
    for i, j in zip(breaks, breaks[1:]):
        acceleration = np.zeros(3)
        if a('thrustN')[i] > 0:
            axis = next(x['axis'] for x in burns if x['enabled'] and
                        x['startS'] <= t[i] < x['startS']+x['durationS'])
            assert axis == 'forward', 'This fixture covers forward impulses only'
            r, v = y[i, :3], y[i, 3:]
            horizontal = v - r*(r@v)/(r@r)
            # Piecewise constant achievement and initial direction for each
            # command interval. The mass/impulse law is checked separately.
            acceleration = horizontal/np.linalg.norm(horizontal)*a('deltaVMps')[i]/(t[j]-t[i])

        def f(_, state):
            r = state[:3]
            return np.r_[state[3:], acceleration-MU*r/np.linalg.norm(r)**3]

        out = solve_ivp(f, (t[i], t[j]), y[i], method='DOP853', t_eval=t[i+1:j+1],
                        rtol=5e-14, atol=1e-10, max_step=45.)
        assert out.success
        y[i+1:j+1] = out.y.T
    offset = y[:, :3]-ref[:, :3]
    residuals = {
        'peakOffsetM': np.max(np.abs(np.linalg.norm(offset, axis=1)-np.r_[a('offsetM'), m['offsetM']])),
        'peakAltitudeM': np.max(np.abs(np.linalg.norm(y[:-1, :3], axis=1)-R-1000*a('altitudeKm'))),
        'peakSpeedMps': np.max(np.abs(np.linalg.norm(y[:-1, 3:], axis=1)-a('speedMps')))}
    if endpoint:
        residuals['finalPositionM'] = np.linalg.norm(offset[-1]-np.array(endpoint['r'])*1000)
        residuals['finalVelocityMps'] = np.linalg.norm(y[-1, 3:]-ref[-1, 3:]-np.array(endpoint['v'])*1000)
    return residuals

def two_sided_view(cos_axis, sin_radius):
    """Projected solid angle of a disk on both faces by direct quadrature."""
    c = np.abs(cos_axis)
    s = np.sqrt(np.maximum(0, 1-c*c))
    z0 = np.sqrt(1-sin_radius**2)
    # Split at the Earth limb incidence where the illuminated face changes.
    z1 = np.maximum(z0, s)
    roots, weights = np.polynomial.legendre.leggauss(40)
    u = (roots+1)/2
    z = z1[:, None]-(z1-z0)[:, None]*u*u
    a = c[:, None]*z
    b = s[:, None]*np.sqrt(1-z*z)
    fraction = np.clip(a/np.maximum(1e-100, b), -1., 1.)
    area = (4/np.pi)*(np.sqrt(np.maximum(0, b*b-a*a))+a*np.arcsin(fraction))
    return c*(1-z1*z1)+(z1-z0)*np.sum(area*u*weights, axis=1)


def shadow(inp, a):
    """Intersect panel cell rays with six individual faces per box."""
    vehicle, q = inp['vehicle'], inp['qualification']
    wing, g = vehicle['panel'], vehicle['geometry']
    parts = {p['id']: [p['xM'], p['yM'], p['zM']] for p in vehicle['components']}
    boxes = [(np.zeros(3), np.array([g['widthM'], g['depthM'], g['heightM']])/2)]
    for ob in q['obstacles']:
        if ob['enabled']:
            center = parts[ob['part']]+np.array([ob['dxMm'], ob['dyMm'], ob['dzMm']])/1000
            boxes.append((center, np.array([ob['widthMm'], ob['depthMm'], ob['heightMm']])/2000))
    width = wing['widthM']
    grid = q['sweep']['shadowGrid']
    u = (np.arange(grid)+.5)/grid
    x, y = [v.ravel() for v in np.meshgrid(u*wing['areaM2']/width, (u-.5)*width)]
    theta = np.deg2rad(a('startPanelDeg'))
    angle = np.deg2rad(a('sunAngleDeg')-a('startPitchDeg'))
    front = a('sunProjection')*np.cos(angle-theta) > 1.e-10
    active = np.flatnonzero(front & (a('sunlightPct')>0))
    out = np.zeros_like(theta)
    if not len(active) or not q['sweep']['applyShadow']:
        return out
    axis = np.column_stack([np.cos(theta), np.zeros_like(theta), -np.sin(theta)])
    surface = np.array(parts['panel'])+x[None, :, None]*axis[active, None, :]
    surface[:, :, 1] += y
    ray = np.column_stack([a('sunProjection')*np.sin(angle), a('sunCross'),
                           a('sunProjection')*np.cos(angle)])[active, None, :]
    occulted = np.zeros(surface.shape[:2], dtype=bool)
    for center, half in boxes:
        rel = surface-center
        for i in range(3):
            j, k = (i+1) % 3, (i+2) % 3
            for face in [-half[i], half[i]]:
                t = (face-rel[:, :, i])/np.where(np.abs(ray[:, :, i])>1e-14, ray[:, :, i], np.nan)
                hits = (t>0) & (np.abs(rel[:, :, j]+t*ray[:, :, j])<half[j])
                occulted |= hits & (np.abs(rel[:, :, k]+t*ray[:, :, k])<half[k])
    out[active] = 100*np.mean(occulted, axis=1)
    return out


def mounting(inp, m):
    """Reference complex-frequency response and vector moments for launcher and parts."""
    vehicle = inp['vehicle']
    structure, qual = inp['operations']['structure'], inp['qualification']
    hardware = qual['mechanics']
    modes = [(structure['modeHz'], structure['dampingPct'], 100)]
    modes.extend((v['naturalHz'], v['lossPct'], v['participationPct'])
                 for v in qual['modes'] if v['enabled'])
    force = structure['forcingHz']
    harmonic = []
    for f, damping, fraction in modes:
        impedance = f*f+2j*f*force*damping/100
        harmonic.append(abs(impedance/(impedance-force*force))*fraction/100)
    peak = structure['launchG']+hardware['harmonicG']*np.linalg.norm(harmonic)
    parts = vehicle['components']
    panel = next(j for j, p in enumerate(parts) if p['type']=='panel')
    bus = next(j for j, p in enumerate(parts) if p['type']=='bus')
    pos = np.array([[p[k] for k in ('xM','yM','zM')] for p in parts+[vehicle['propulsion']]])
    masses = np.array([p['massKg'] for p in parts]+[vehicle['propulsion']['propellantKg']])
    masses[bus] += structure['harnessKg']
    centers = pos.copy()
    half = vehicle['panel']['areaM2']/(2*vehicle['panel']['widthM'])
    centers[panel] += Rotation.from_euler('y', hardware['panelLaunchDeg'], degrees=True).apply([half,0,0])
    centers[bus] = np.average(centers, axis=0, weights=masses)
    masses[bus] = masses.sum()
    settings = {p['part']: p for p in qual['mounts']}
    margins = []
    for j, p in enumerate(parts):
        mount = settings.get(p['id'], hardware)
        load = np.eye(3)['XYZ'.index(hardware['loadAxis'])]*peak*9.80665*masses[j]/mount['fasteners']
        axial = np.linalg.norm(load)
        moment = np.linalg.norm(np.cross((centers[j]-pos[j])*1000, load))+mount['offsetMm']*axial
        stress = axial/mount['areaPerFastenerMm2']+moment/mount['sectionPerFastenerMm3']
        margins.append(mount['allowableMpa']-hardware['safetyFactor']*stress)
    return {'dynamicLoadG': abs(peak-m['peakResponseG']),
            'stressMarginMpa': abs(min(margins)-m['minStressMarginMpa'])}


def budgets(inp, m, a):
    """Reconstruct the electrical, thermal and rocket-equation balances."""
    vehicle = inp['vehicle']
    cell, wing, env, engine = [vehicle[k] for k in ('battery', 'panel', 'environment', 'propulsion')]
    dt = a('dtS')
    watts = {r['id']: 100/r['efficiencyPct'] for r in vehicle['rails']}
    parts = {p['id']: p for p in vehicle['components']}
    demand = sum(a('deviceW_'+k)*watts[p['rail']] for k, p in parts.items())
    voltage = a('busV')+cell['resistanceOhm']*a('batteryA')
    converted = voltage*a('batteryA')*np.where(a('batteryA')>0, 100/cell['dischargeEfficiencyPct'],
                                               cell['chargeEfficiencyPct']/100)
    initial_wh = cell['capacityWh']*cell['initialHealthPct']*cell['initialPct']/10000
    battery_wh = initial_wh-np.cumsum(converted*dt/3600)
    # Account for saturation when capacity fades with age and cycling.
    capacity = cell['capacityWh']*a('healthPct')/100
    battery_wh -= np.maximum.accumulate(np.maximum(0, battery_wh-capacity))
    # The actual flux, orientation and shadow history are shared. Integrate
    # Earth irradiance by solid angle and reconstruct each discrete heat flow.
    pitch = np.deg2rad(a('startPanelDeg')+a('startPitchDeg'))
    sun = np.deg2rad(a('sunAngleDeg'))
    flux = env['solarFluxWm2']*a('sunlightPct')/100
    cosine = np.cos(pitch-sun)*a('sunProjection')
    albedo = flux*env['albedo']*np.maximum(0, np.cos(sun)*a('sunProjection'))
    sin_radius = R/(R+1000*a('altitudeKm'))
    view = two_sided_view(np.cos(pitch), sin_radius)
    blocked = shadow(inp, a)
    panel_flux = flux*(1-wing['shadowPct']/100)*(1-blocked/100)*wing['areaM2']
    temperatures = {p['id']: a('nodeK_'+p['id']) for p in vehicle['thermalNodes']}
    heat = {}
    for p in vehicle['thermalNodes']:
        node = p['id']
        temp = temperatures[node]
        prev = np.r_[p['initialK'], temp[:-1]]
        earth = env['earthIRWm2']*p['emissivity']+albedo*p['absorptance']
        heat[node] = p['absorptance']*p['sunAreaM2']*flux+earth*p['earthAreaM2']*sin_radius**2
        area = p['emittingAreaM2']
        if node == parts['panel']['node']:
            efficiency = wing['efficiencyPct']*(1-m['degradationPct']/100)/100
            eff = np.clip(efficiency*(1-wing['tempLossPctPerK']/100*(prev-298)), 0, p['absorptance'])
            generation = panel_flux*np.maximum(cosine, 0)*eff
            heat[node] += view*wing['areaM2']*earth+p['absorptance']*panel_flux*np.abs(cosine)
            heat[node] -= generation-a('curtailedW')
            area += 2*wing['areaM2']
        heat[node] -= 5.670374419e-8*area*p['emissivity']*(temp**4-env['backgroundK']**4)
        heat[node] -= p['capacityJPerK']*(temp-prev)/dt
    for edge in vehicle['thermalLinks']:
        start, stop = edge['from'], edge['to']
        exchange = edge['conductanceWPerK']*(temperatures[stop]-temperatures[start])
        heat[start] += exchange
        heat[stop] -= exchange
    for k, part in parts.items():
        heat[part['node']] += a('deviceW_'+k)*part['heatPct']/100
    heat[parts['battery']['node']] += a('batteryLossW')
    heat[parts['bus']['node']] += demand-sum(a('deviceW_'+k) for k in parts)
    impulse = np.sum(dt*a('thrustN'))
    exhaust = engine['ispS']*9.80665
    burn = impulse/exhaust
    start_kg = sum(p['massKg'] for p in parts.values())+engine['propellantKg']+inp['operations']['structure']['harnessKg']
    return {
        'fuelKg': abs(engine['propellantKg']-burn-m['propellantKg']),
        'wetMassKg': abs(start_kg-burn-m['finalMassKg']),
        'deltaVMps': abs(-exhaust*np.log1p(-burn/start_kg)-m['deltaVMps']),
        'shadowPct': np.max(np.abs(blocked-a('blockedPct'))),
        'generationW': np.max(np.abs(generation-a('solarW'))),
        'deviceLoadW': np.max(np.abs(demand-a('powerW'))),
        'energyWh': np.max(np.abs(battery_wh-a('energyWh'))),
        'peakThermalNodeW': max(np.max(np.abs(q)) for q in heat.values()),
        'usedWh': abs(np.sum(dt*demand)/3600-m['energyUsedWh']),
        'generatedWh': abs(np.sum(dt*generation)/3600-m['energyGeneratedWh']),
        'powerW': np.max(np.abs(generation-a('curtailedW')+a('busV')*a('batteryA')-demand)),
        'minimumChargePct': abs(min(cell['initialPct'], np.min(100*battery_wh/capacity))-m['minBatteryPct'])}


def observations(inp, m, a, products, transfers):
    """Reassemble products from fragments and evaluate epochs independently."""
    operations = inp['operations']
    request = operations['requests']
    ground = operations['network']
    raw = request['rawMB']
    processed = raw/request['compression']
    segments = defaultdict(list)
    rows = {round(t, 6): i for i, t in enumerate(a('tS'))}
    sent = np.zeros(len(rows))
    rates = np.zeros(len(rows))
    for x in transfers:
        j = rows[round(x['tS'], 6)]
        assert a('recorderOn')[j] and a('downlinkOn')[j]
        assert a('station')[j] == x['station']
        assert x['mb'] > 0 and x['arrivalS'] >= x['endS']
        sent[j] += x['mb']
        rate = ground['relayMbps'] if x['station'] == 'Relay' else ground['downlinkMbps']
        if ground['scaleWithElevation'] and x['station'] != 'Relay':
            rate *= np.sin(np.deg2rad(a('elevationDeg')[j]))
        rates[j] = rate/8*ground['protocolPct']/100*(1-ground['weatherLossPct']/100)
        segments[x['id']].append(x)
    elapsed, receipts, ids = [], [], set()
    captured = compressed = discarded = 0
    for p in products:
        assert p['id'] not in ids
        ids.add(p['id'])
        pieces = segments.get(p['id'], [])
        assert p['deadlineS'] == p['requestedS']+request['deadlineS']
        if p['captureS'] is None:
            assert not pieces and p['status'] != 'delivered'
            continue
        captured += 1
        assert p['qualityPct'] >= request['qualityMinPct'] and p['clockNs'] <= request['maxClockNs']
        size = raw if p['processedS'] is None else processed
        compressed += raw-size
        if pieces:
            assert p['processedS'] is not None and min(x['tS'] for x in pieces) >= p['processedS']-1e-7
        outstanding = size-sum(x['mb'] for x in pieces)
        assert outstanding >= -1e-8
        arrived = False
        if pieces and abs(outstanding) < 1e-8:
            time = max(x['arrivalS'] for x in pieces)+ground['groundProcessingS']
            receipts.append(abs(p['receiptS']-time))
            arrived = time <= min(p['deadlineS'], m['durationS'])+1e-7
            if arrived:
                elapsed.append(time-p['requestedS'])
        elif p['deadlineS'] <= m['durationS'] and operations['processing']['discardExpired']:
            discarded += outstanding
        assert arrived == (p['status'] == 'delivered')
    assert set(segments) <= ids
    assert len(products) == m['requested'] and captured == m['captured']
    assert len(elapsed) == m['delivered'] and sum(a('transferAccepted')) == m['timingPackets']
    assert np.sum(a('detected')) == m['detected'] and np.sum(a('falseAlarm')) == m['falseAlarms']
    valid = np.isfinite(a('sampleS'))
    tags = a('receiveTagS')[valid]-a('sampleS')[valid]
    traffic = sent+a('acquisitionBusMB')+a('processingBusMB')
    capacity = operations['processing']['busMBps']*a('dtS')
    return {
        'sampleTagNs': np.max(np.abs(tags*1e9-a('clockNs')[valid]), initial=0),
        'clockP95Ns': abs(np.nanquantile(np.abs(a('clockNs')), .95, method='inverted_cdf')-m['clockP95Ns']),
        'availabilityPct': abs(100*np.sum(a('dtS')*a('fix'))/m['durationS']-m['availabilityPct']),
        'timelineS': np.max(np.abs(np.r_[a('tS')[1:], m['durationS']]-a('tS')-a('dtS'))),
        'deliveryPct': abs(100*len(elapsed)/len(products)-m['onTimePct']),
        'meanLatencyS': abs(np.mean(elapsed)-m['meanLatencyS']) if elapsed else 0,
        'receiptS': max(receipts, default=0),
        'overCapacityMB': np.max(np.maximum(0, sent-a('dtS')*rates)),
        'busOverCapacityMB': np.max(np.maximum(0, traffic-capacity)),
        'storageMB': max(abs(sent.sum()-m['sentMB']), abs(discarded-m['discardedMB']),
                         abs(captured*raw-compressed-discarded-sent.sum()-m['remainingMB']))}


def processor(inp, m, a, products):
    """Check saturated service separately from average utilization.

    With partial final intervals, processor seconds follow the byte ledger
    while peak utilization follows the active service ceiling. Product work
    excludes the unprocessed portion of any unfinished or discarded job.
    """
    config = inp['operations']['processing']
    raw = inp['operations']['requests']['rawMB']
    rate = config['throughputMBps']
    dt = a('dtS')
    online = a('cpuOn').astype(bool)
    work = a('processingBusMB')
    assert np.all(np.isfinite(work)) and np.all(work >= 0)
    assert np.all(online[work > 0] & a('recorderOn')[work > 0].astype(bool))
    # The campaign has no periodic CPU task reservations. Housekeeping alone
    # consumes time while the processor is powered, even between observations.
    assert not any(t['enabled'] for t in inp['avionics']['tasks'])
    background = online * (config['housekeepingPct']/100)
    assert np.all(a('taskPct') == 0)
    available = np.maximum(0., config['ceilingPct']/100-background)
    active_load = np.minimum(config['busMBps']/rate, available)
    peaks = 100*(background+np.where(work > 0, active_load, 0.))
    # Recompute integrated CPU seconds without using the per-step workload.
    processed = sum(raw-p['workMB'] for p in products if p['captureS'] is not None)
    busy_seconds = np.dot(background, dt) + processed/rate
    ledger_seconds = dt*(a('cpuMeanPct')/100-background)
    measured = m['meanCpuPct']*m['durationS']/100
    return {
        'peakCpuPct': max(abs(np.max(peaks)-m['peakCpuPct']), np.max(np.abs(peaks-a('cpuPct')))),
        'cpuWorkS': max(abs(busy_seconds-measured), abs(busy_seconds-np.dot(dt, a('cpuMeanPct'))/100)),
        'cpuBytesMB': max(abs(processed-np.sum(work)), np.max(np.abs(rate*ledger_seconds-work)),
                         np.max(np.maximum(0., work-rate*dt*active_load)))}


# Numerical regression limits for this matched four-hour synthetic fixture.
# Units are suffixes on each metric. These are not hardware accuracy claims.
LIMITS = {
    'peakOffsetM': .01, 'peakAltitudeM': .01, 'peakSpeedMps': 1e-5,
    'finalPositionM': .01, 'finalVelocityMps': 1e-5,
    'fuelKg': 1e-10, 'wetMassKg': 1e-10, 'deltaVMps': 1e-9,
    'dynamicLoadG': 1e-8, 'stressMarginMpa': 1e-8,
    'shadowPct': 1e-8, 'generationW': 1e-8, 'deviceLoadW': 1e-8, 'energyWh': 1e-8,
    'peakThermalNodeW': 1e-5, 'usedWh': 1e-8, 'generatedWh': 1e-8,
    'powerW': 1e-8, 'minimumChargePct': 1e-8,
    'sampleTagNs': .002, 'clockP95Ns': 1e-9, 'availabilityPct': 1e-8,
    'timelineS': 1e-8, 'deliveryPct': 1e-8, 'meanLatencyS': 1e-8, 'receiptS': 1e-8,
    'overCapacityMB': 1e-8, 'storageMB': 1e-8,
    'peakCpuPct': 1e-9, 'cpuWorkS': 1e-8, 'cpuBytesMB': 1e-8, 'busOverCapacityMB': 1e-8,
}


def main():
    source = FIXTURES.read_bytes()
    data = json.loads(source)
    checks, failures = [], []
    for f in data['fixtures']:
        col = {k: np.array(v, dtype=str if k == 'station' else float)
               for k, v in zip(data['columns'], zip(*f['rows']))}
        args = f['inputs'], f['metrics'], col.__getitem__
        m = f['metrics']
        errors = trajectory(*args, f['finalDeviation'])
        errors.update(mounting(f['inputs'], m))
        errors.update(budgets(*args))
        errors.update(observations(*args, f['products'], f['transfers']))
        errors.update(processor(*args, f['products']))
        assert errors.keys() == LIMITS.keys()
        failed = [k for k, v in errors.items() if not np.isfinite(v) or abs(v) > LIMITS[k]]
        if failed:
            failures.append((f['name'], failed))
        checks.append({'case': f['name'], 'inputSha256': f['digest'],
                       'stepS': f['inputs']['operations']['timing']['stepS'],
                       'intervals': len(f['rows']), 'transfers': len(f['transfers']),
                       'requests': m['requested'], 'onTime': m['delivered'], 'onTimePct': m['onTimePct'],
                       'deltaVMps': m['deltaVMps'], 'maxBlockedPct': m['maxBlockedPct'],
                       'minimumStressMarginMpa': m['minStressMarginMpa'], 'minBatteryPct': m['minBatteryPct'],
                       'clockP95Ns': m['clockP95Ns'], 'requirementsPassed': m['passed'],
                       'budgetFailures': m['budgetFailures'], 'gateFailures': m['gateFailures'],
                       'engineeringFeasible': m['engineeringFeasible'],
                       'peakCpuPct': m['peakCpuPct'], 'meanCpuPct': m['meanCpuPct'],
                       'energyGeneratedWh': m['energyGeneratedWh'], 'errors': errors, 'failed': failed})
        print(f['name'], 'failed '+str(failed) if failed else 'passed')
    report = {
        'scenario': 'Meridian integrated four-hour circular-orbit campaign',
        'method': 'Independent absolute two-body DOP853 integration, mounts, shadows, disk quadrature, node, rail, CPU, recorder, timestamp and fragment balances.',
        'scope': 'Shared achieved commands, environmental inputs and observation histories. Checks numerical consistency. No external hardware or measurement validation.',
        'fixtureSha256': hashlib.sha256(source).hexdigest(),
        'numpy': np.__version__, 'scipy': scipy.__version__,
        'cases': len(checks), 'checksPerCase': len(LIMITS), 'failedCases': len(failures),
        'totals': {k: sum(c[k] for c in checks) for k in ['intervals', 'transfers', 'requests', 'onTime']},
        'limits': LIMITS, 'maxAbsoluteErrors': {k: max(c['errors'][k] for c in checks) for k in LIMITS},
        'casesChecked': checks}
    path = ROOT/'validation/engineering-independent.json'
    path.write_text(json.dumps(report, indent=2, allow_nan=False)+'\n', encoding='utf-8')
    print('Totals', report['totals'])
    print('Maximum absolute errors', report['maxAbsoluteErrors'])
    if failures:
        raise AssertionError(failures)


if __name__ == '__main__':
    main()
