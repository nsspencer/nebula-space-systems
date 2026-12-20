"""Independent antenna gain checks for the two simulated Sable packages.

Only scenario inputs are read. The Gaussian helix is an engineering model,
not a field solution for a particular feed, conductor or ground plane.
Run python validation/sable_patterns.py to regenerate the comparison fixture.
"""
import json
from pathlib import Path

import numpy as np
from scipy.constants import speed_of_light
from scipy.optimize import brentq


def _sum_voltage(n, cycles):
    """Sum fields of equal-amplitude sources symmetric about the phase centre."""
    # Pair the complex conjugates to keep large spatial grids inexpensive.
    field = n % 2
    for offset in np.arange((n - 1) / 2, 0, -1):
        field = field + 2 * np.cos(2 * np.pi * offset * cycles)
    return field


def gain_dbi(antenna, frequency_mhz, azimuth_deg, off_deg, *, direct=False):
    """Sable local boresight patterns. Inputs may be broadcast NumPy arrays.

    The fixture explicitly sums complex voltages of every element. For the
    larger pass and coverage calculations the rectangular layout is separable.
    """
    p = antenna
    if (p['law'] != 'local' or p['mountOffDeg'] != 0 or p['rollDeg'] != 0):
        raise ValueError('This comparison assumes Sable local-axis mounts.')
    f, az, theta = np.broadcast_arrays(frequency_mhz, azimuth_deg, off_deg)
    design_length = speed_of_light / (p['frequencyMHz'] * 1e6)
    wavelength = speed_of_light / (f * 1e6)
    tilt = np.abs(90 - theta)
    if p['model'] == 'helical':
        circumference = p['circumference'] * design_length
        length = p['turns'] * p['pitch'] * design_length
        peak = 15 * p['efficiency'] * (circumference / wavelength)**2 * (length / wavelength)
        half_angle = 26 * wavelength / circumference * np.sqrt(wavelength / length)
        relative = np.exp(-np.log(2) * ((90 - tilt) / half_angle)**2)
    elif p['model'] == 'array':
        if p['steerOffDeg'] != 0:
            raise ValueError('This reference assumes broadside excitation.')
        nx, ny = p['columns'], p['rows']
        peak = p['efficiency'] * 10**(p['elementDbi'] / 10) * nx * ny
        radius = np.cos(np.deg2rad(tilt)) * design_length / wavelength
        x = p['spacingX'] * radius * np.cos(np.deg2rad(az))
        y = p['spacingY'] * radius * np.sin(np.deg2rad(az))
        if direct:
            voltage = sum(np.exp(2j * np.pi * (col * x + row * y))
                          for row in range(ny) for col in range(nx))
        else:
            voltage = _sum_voltage(nx, x) * _sum_voltage(ny, y)
        element = np.sin(np.deg2rad(tilt))**p['exponent']
        relative = element * (abs(voltage) / (nx * ny))**2
    else:
        raise ValueError(f"Unsupported Sable pattern {p['model']}")
    rear = np.where(theta > 90, p['rearDb'], 0)
    # The analytic antenna specification clips power to 200 dB below peak
    # before applying the rear-hemisphere attenuation.
    return 10 * np.log10(peak * np.maximum(relative, 1e-20)) - rear


def _pattern(p, carriers):
    frequency = p['frequencyMHz']

    def probe(f, az, theta):
        raw = gain_dbi(p, f, az, theta, direct=True)
        paired = gain_dbi(p, f, az, theta)
        # Protect the faster paired-element path used for spatial coverage.
        np.testing.assert_allclose(paired, raw, atol=2e-6, rtol=0)
        return raw

    peak = probe(frequency, 0, 0)
    widths = []
    for az in (0, 90):
        def half_power(theta):
            return probe(frequency, az, theta) - peak + 10 * np.log10(2)
        widths.append(2 * brentq(half_power, 0, 30))

    first_nulls = []
    if p['model'] == 'array':
        for az, n, pitch in ((0, p['columns'], p['spacingX']), (90, p['rows'], p['spacingY'])):
            null = np.rad2deg(np.arcsin(1 / (n * pitch)))
            first_nulls.append([az, null, probe(frequency, az, null)])
        # Add two off-carrier probes to exercise frequency scaling over the pass.
        carriers = sorted(carriers + [min(carriers) - .05, max(carriers) + .05])
    # Both patterns have inversion symmetry in the aperture plane. Reuse
    # positive angles for the opposite cut and a single azimuth for the helix.
    cuts = (0, 45, 90) if p['model'] == 'array' else (0,)
    angles = np.arange(0, 360, 15) if p['model'] == 'array' else np.array([0])
    return dict(peakDbi=peak, widthDeg=widths, firstNulls=first_nulls,
                cuts=probe(frequency, np.array(cuts)[:, None], np.arange(721) / 4).tolist(),
                carriersMHz=carriers,
                grid=probe(np.array(carriers)[:, None, None], angles[:, None], np.arange(0, 181, 5)).tolist())


def main():
    folder = Path(__file__).resolve().parent
    patterns, packages = [], {}
    for key in ('Sable-study', 'Sable-selected'):
        with (folder.parent / 'output' / 'Sable' / (key + '.json')).open(encoding='utf8') as f:
            nodes = json.load(f)['project']['lab']['nodes']
        carriers = sorted(n['params']['frequencyMHz'] for n in nodes if 'downlink' in n)
        assert len(carriers) == 3
        packages[key] = {}
        for node in nodes:
            if 'antenna' not in node:
                continue
            p = node['antenna'] | node['params']
            assert p == node['antenna'], 'Promoted antenna parameters have diverged.'
            if (p, carriers) not in patterns:
                patterns.append((p, carriers))
            packages[key][node['name']] = patterns.index((p, carriers))
        assert len(packages[key]) == 4
    result = dict(packages=packages, patterns=[_pattern(*pair) for pair in patterns])
    with (folder / 'sable-patterns.json').open('w', encoding='utf8') as out:
        json.dump(result, out, allow_nan=False, separators=(',', ':'))
        out.write('\n')


if __name__ == '__main__':
    main()
