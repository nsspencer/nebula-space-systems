"""Orekit reference geometry for the 48-hour Tidewatch design.

Initialize the JVM and Orekit data before importing this module. The only
trajectory input is an independent pv(seconds_from_start) in GCRF, SI units.
The rectangle, terminal and pointing law are authored here. No application
coordinates, coverage maps, spacecraft attitudes or event epochs are read.
"""
from functools import lru_cache
from math import radians, sin, tan

import numpy as np
from scipy.optimize import brentq, minimize_scalar
from org.hipparchus.geometry.euclidean.threed import Line, Vector3D as V
from org.orekit.bodies import GeodeticPoint, OneAxisEllipsoid
from org.orekit.frames import FramesFactory, LOFType, TopocentricFrame
from org.orekit.geometry.fov import DoubleDihedraFieldOfView
from org.orekit.propagation.events import VisibilityTrigger


STOP = 48 * 3600
ALONG, ACROSS = radians(3), radians(20)
MASK = radians(10)
TRIGGER = VisibilityTrigger.VISIBLE_AS_SOON_AS_PARTIALLY_IN_FOV
ROOT_TOL = 1e-7   # seconds


def _rays():
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    edges = []
    for a, b in zip(corners, corners[1:] + corners[:1]):
        for i in range(1, 8):
            edges.append(tuple(u + i * (v-u)/8 for u, v in zip(a, b)))
    return [(0, 0)] + corners + edges


def _grid(spacing):
    cells = []
    for i in range(round(5/spacing)):
        for j in range(round(6/spacing)):
            cells.append(dict(latitude=36 + (i+.5)*spacing, longitude=-79 + (j+.5)*spacing,
                              intervals=[]))
    return dict(spacing=spacing, cells=cells)


def _access(samples, margin):
    # Every accepted pass lasts at least 60 s. Sampling every 20 s brackets
    # both edges without relying on a list of candidate passes from Studio.
    edges = [0.] if samples[0][1] >= 0 else []
    for (a, x), (b, y) in zip(samples, samples[1:]):
        if (x >= 0) != (y >= 0):
            edges.append(brentq(margin, a, b, xtol=ROOT_TOL))
    if samples[-1][1] >= 0:
        edges.append(float(STOP))
    assert len(edges) % 2 == 0
    return [[a, b] for a, b in zip(edges[::2], edges[1::2]) if b-a >= 60]


def geometry(pv, start, itrf, sun, *, search_step=1.0, spacings=(.5, .25), record_dark=False):
    """Return UTC-relative edges in seconds, ITRF hits in m and area percent."""
    assert search_step in (1., .5, .25)
    gcrf, teme = FramesFactory.getGCRF(), FramesFactory.getTEME()
    earth = OneAxisEllipsoid(6378137., 1./298.257223563, itrf)
    camera = DoubleDihedraFieldOfView(V.PLUS_K, V.PLUS_J, ALONG, V.PLUS_I, ACROSS, 0.)
    lof = LOFType.LVLH_CCSDS

    def site(lat, lon):
        return GeodeticPoint(radians(lat), radians(lon), 0.)

    station = TopocentricFrame(earth, site(37.93, -75.47), 'Wallops')
    center = earth.transform(site(38.5, -76))
    grids = [_grid(spacing) for spacing in spacings]
    cells = [c for g in grids for c in g['cells']]
    sites = [site(c['latitude'], c['longitude']) for c in cells]
    locations = [earth.transform(s) for s in sites]
    xyz = np.array([list(p.toArray()) for p in locations])
    frames = [TopocentricFrame(earth, s, str(i)) for i, s in enumerate(sites)]

    def station_margin(t):
        date = start.shiftedBy(float(t))
        return station.getElevation(pv(float(t)).getPosition(), gcrf, date) - MASK

    samples, possible = [], set()
    for t in range(0, STOP+1, 20):
        date = start.shiftedBy(float(t))
        r = pv(float(t)).getPosition()
        samples.append((t, station.getElevation(r, gcrf, date) - MASK))
        fixed = gcrf.getStaticTransformTo(itrf, date).transformPosition(r)
        # For this LEO, even the far corner intercepts within 700 km,
        # all sites are within 400 km of center and ground-relative motion
        # is under 180 km per 20 s. Screen a wider 1,500 km neighborhood.
        if fixed.distance(center) < 1.5e6:
            k = int(1/search_step)
            possible.update(range(max(0, (t-20)*k), min(STOP, t+20)*k+1))
    access = _access(samples, station_margin)

    @lru_cache(maxsize=512)
    def look(t):
        date, state = start.shiftedBy(float(t)), pv(float(t))
        fixed = gcrf.getStaticTransformTo(itrf, date)
        pos = fixed.transformPosition(state.getPosition())
        camera_from_gcrf = lof.rotationFromInertial(date, state)
        # Hipparchus applyTo(Rotation) composes R_this * R_argument.
        camera_from_fixed = camera_from_gcrf.applyTo(fixed.getRotation().revert())
        return date, pos, camera_from_fixed

    # Screen only. A 10 km allowance on each tangent plane exceeds 0.5 s
    # of relative motion. Discard the far side of Earth by slant range.
    # Solve each candidate with Orekit's spherical FoV and elevation below.
    buckets = [[] for _ in cells]
    for k in sorted(possible):
        _, pos, to_camera = look(k*search_step)
        displacement = xyz - np.array(pos.toArray())
        x, y, z = np.array(to_camera.getMatrix()) @ displacement.T
        margin = np.minimum(z*tan(ALONG) - abs(x), z*tan(ACROSS) - abs(y))
        candidates = (margin >= -10000) & (z <= 750000)
        for i in np.flatnonzero(candidates):
            group = buckets[i]
            if not group or group[-1][1] + 1 != k:
                group.append([k, k, k, margin[i]])
            else:
                group[-1][1] = k
                if margin[i] > group[-1][3]:
                    group[-1][2:] = k, margin[i]

    pre_light = [0] * len(cells)
    for i, contacts in enumerate(buckets):
        topo = frames[i]

        def field(t):
            date, position, to_camera = look(t)
            ray = to_camera.applyTo(locations[i].subtract(position))
            return min(-camera.offsetFromBoundary(ray, 0., TRIGGER),
                       topo.getElevation(position, itrf, date) - MASK)

        def daylight(t):
            date = start.shiftedBy(float(t))
            return topo.getElevation(sun.getPosition(date, itrf), itrf, date)

        for left, right, peak, _ in contacts:
            a = max((left-1)*search_step, 0.)
            b = min((right+1)*search_step, float(STOP))
            m = peak*search_step
            if field(m) <= 0:
                # A corner crossing can be shorter than a search step.
                result = minimize_scalar(lambda t: -field(t), bounds=(a, b),
                                         method='bounded', options={'xatol': ROOT_TOL})
                if result.fun >= 0:
                    continue
                m = result.x
            if field(a) < 0:
                a = brentq(field, a, m, xtol=ROOT_TOL)
            else:
                assert a == 0
            if field(b) < 0:
                b = brentq(field, m, b, xtol=ROOT_TOL)
            else:
                assert b == STOP
            pre_light[i] += 1
            if record_dark:
                cells[i].setdefault('unfiltered', []).append([a, b])
            # One short pass cannot contain both sunrise and sunset here.
            day_a, day_b = daylight(a), daylight(b)
            if day_a < 0 and day_b < 0:
                continue
            if day_a < 0:
                a = brentq(daylight, a, b, xtol=ROOT_TOL)
            if day_b < 0:
                b = brentq(daylight, a, b, xtol=ROOT_TOL)
            if b > a:
                cells[i]['intervals'].append([a, b])

    # Spherical area fractions. The common radius and Δlongitude cancel.
    counts = []
    for grid in grids:
        h = grid['spacing']/2
        areas = [sin(radians(c['latitude']+h)) - sin(radians(c['latitude']-h)) for c in grid['cells']]
        covered = sum(a for a, c in zip(areas, grid['cells']) if c['intervals'])
        grid['areaPct'] = 100 * covered / sum(areas)
        n = len(grid['cells'])
        counts.append(sum(pre_light[:n]))
        pre_light = pre_light[n:]

    # Recovery of the actual footprint uses Orekit's closest ellipsoid hit,
    # independent of ground-cell sampling, Earth radius shortcuts or dark time.
    rays = _rays()
    directions = [V(x*tan(ALONG), y*tan(ACROSS), 1.) for x, y in rays]
    for direction in directions[1:]:
        assert abs(camera.offsetFromBoundary(direction, 0., TRIGGER)) < 1.e-12
    times = set(range(0, STOP+1, 1800)) | {600, 2700, 3000}
    for a, b in access:
        times.add(round((a+b)/2))
        # Include a real imaging pass in this neighborhood when available.
        candidates = [(x, y) for cell in grids[0]['cells'] for x, y in cell['intervals']
                      if a <= x and y <= b]
        if candidates:
            x, y = max(candidates, key=lambda pair: pair[1]-pair[0])
            times.add(round((x+y)/2))
    footprints = []
    max_teme_difference = 0.
    for t in sorted(times):
        date, position, to_camera = look(t)
        state_teme = gcrf.getTransformTo(teme, date).transformPVCoordinates(pv(float(t)))
        from_teme = teme.getStaticTransformTo(itrf, date).getRotation()
        alt = from_teme.applyTo(lof.rotationFromInertial(date, state_teme).revert())

        def intercept(d):
            line = Line(position, position.add(d.scalarMultiply(1.e6)), 1.e-9)
            hit = earth.getCartesianIntersectionPoint(line, position, itrf, date)
            assert hit is not None and d.dotProduct(hit.subtract(position)) > 0
            return hit

        points = []
        for d in directions:
            hit = intercept(to_camera.applyInverseTo(d))
            points.append(list(hit.toArray()))
            max_teme_difference = max(max_teme_difference, hit.distance(intercept(alt.applyTo(d))))
        footprints.append(dict(t=t, points=points))
    look.cache_clear()
    return dict(access=access, grids=grids, footprints=footprints, rays=rays,
                diagnostics=dict(fieldIntervals=counts, maxTemeDifferenceM=max_teme_difference,
                                 searchStepS=search_step))
