"""Cross-check the Studio effects integrator with a residual-range formulation.

Run from the project root with NumPy, SciPy and Node. Uses a local copy
of NIST PSTAR from the public form, requesting it once if absent. The
test fluences and response curves are analytic numerical challenges only.
"""
import json
from pathlib import Path
import re
import subprocess
import urllib.request

import numpy as np
from scipy.integrate import quad
from scipy.interpolate import PchipInterpolator
from scipy.special import roots_legendre
from scipy.stats import poisson

PSTAR = Path(".orbital-cache/radiation/pstar-al.html")
if not PSTAR.exists():
    PSTAR.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(
        "https://physics.nist.gov/cgi-bin/Star/ap_table-t.pl",
        b"prog=PSTAR&matno=013&Energies=&ShowDefault=on", timeout=30
    ) as response:
        PSTAR.write_bytes(response.read())
html = PSTAR.read_text(encoding="utf8", errors="replace")
assert "ALUMINUM" in html.upper()
rows = np.asarray([list(map(float, row.split())) for row in html.split("<br>")
                   if re.match(r"^\s*\d\.\d{3}E[+-]\d", row)])
energies, ranges = rows[:, 0], rows[:, 4]
assert (energies <= 1000).sum() == 121 and ranges[energies == 10][0] == .1705
le, lr = np.log(energies), np.log(ranges)
slope = np.diff(le) / np.diff(lr)
pchip = PchipInterpolator(lr, le)
# O'Brien, ATR-2016-03268, eqs. 11, 12, 13. Ascending powers of ln(E).
niel = {
    "Si": (-2.774328, -.9613505, .002581182, .02818910, .003200604, -.001386437,
           -.0002098495, .00003222443, .000004819647, -2.548842e-7, -3.77234e-8),
    "GaAs": (-2.926445, -.9202241, -.03452284, .02050628, .006340144, -.0006026951,
             -.0002925291, .00001315995, .000005595386, -1.089147e-7, -3.899905e-8),
}
neutron = {"Si": 2.02e-3, "GaAs": 5.83e-4}
# The reference uses synthetic power laws to eliminate spectrum interpolation
# ambiguity. Both endpoints of each energy span lie on the PSTAR grid.
spectra = [(.1, 400, 1e8, -1.8), (10, 1000, 2e8, -2.7)]
p_axis, p_cs = np.array([0, 5, 20, 35, 100, 1000]), np.array([0, 0, 7, 13, 5, 5])*1e-10
i_axis, i_cs = [0, 3, 8, 10, 20, 100], np.array([0, 0, 1, 8, 13, 15])*1e-7
devices = 7
nodes, weights = roots_legendre(48)


def table(x, y):
    return "\n".join(f"{u},{v}" for u, v in zip(x, y))


def fluence(spec):
    a, b, k, s = spec
    return {"energy": [a, b], "fluence": [k*a**s, k*b**s]}


def fold(spec, thickness, material, cubic=False):
    a, b, k, s = spec
    lo = max(ranges[0], ranges[energies == a][0]-thickness)
    hi = ranges[energies == b][0]-thickness
    # Partition on the residual range, both shifted and unshifted PSTAR knots.
    split = np.unique(np.r_[lo, hi, ranges, ranges-thickness])
    split = split[(lo <= split) & (split <= hi)]
    r0, r1 = split[:-1], split[1:]
    r = (r1+r0)/2 + nodes[:, None]*(r1-r0)/2
    dr = (r1-r0)*weights[:, None]/2
    initial = r+thickness
    if cubic:
        log_energy = pchip(np.log(r))
        log_incident = pchip(np.log(initial))
        exponent = pchip.derivative()(np.log(initial))
    else:
        log_energy = np.interp(np.log(r), lr, le)
        log_incident = np.interp(np.log(initial), lr, le)
        exponent = slope[np.searchsorted(ranges, initial)-1]
    incident = np.exp(log_incident)
    # Differential fluence per residual g/cm². Integration variable and
    # Jacobian differ from the browser implementation.
    dF = k*incident**s * exponent*incident/initial * dr
    ddd = dF*np.exp(np.polynomial.polynomial.polyval(log_energy, niel[material]))
    count = dF*np.interp(np.exp(log_energy), p_axis, p_cs)*devices
    return np.array([ddd.sum(), dF.sum(), count.sum()])


def evaluate(depth, material, cubic=False):
    ddd, f, p = sum(fold(spec, depth*.27, material, cubic) for spec in spectra)
    ion = devices*quad(lambda x: np.interp(x, i_axis, i_cs)*1e5/x**2, 1, 100, points=i_axis[1:-1])[0]
    return dict(ddd=ddd, neq=ddd/neutron[material], transmittedProtons=f, protonEvents=p,
                ionEvents=ion, events=p+ion, probability=poisson.sf(0, p+ion))


def inputs(depth, material):
    trap = fluence(spectra[0])
    return dict(depthMm=depth, material=material, count=devices,
                energyMeV=trap['energy'], protonFluence=trap['fluence'], solar=fluence(spectra[1]),
                protonCrossSection=table(p_axis, p_cs), ionCrossSection=table(i_axis, i_cs),
                ionSpectrum="1,1e5\n100,10")


cases = [(d, m) for m in ("Si", "GaAs") for d in (0, .05, .1, 1, 2.54, 5, 10, 25, 50)]
results = json.loads(subprocess.check_output([
    "node", "--input-type=module", "-e",
    "import {readFileSync} from 'node:fs';"
    "import {radiationEffects} from './public/radiation-effects.mjs';"
    "console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(radiationEffects)));"
], input=json.dumps([inputs(*c) for c in cases]), text=True))
err, sensitivity = [], []
for (depth, material), result in zip(cases, results, strict=True):
    ref, alt = evaluate(depth, material), evaluate(depth, material, True)
    err.append([abs(result[k]/v-1) for k, v in ref.items()])
    sensitivity.append([abs(alt[k]/v-1) for k, v in ref.items()])
    if depth == 2.54:
        print(material, depth, json.dumps(ref))
for index, k in enumerate(ref):
    print(f"{k:20s} peak relative error {np.max(err, axis=0)[index]:.4g}    "
          f"range interpolation sensitivity {np.max(sensitivity, axis=0)[index]:.4g}")
assert np.max(err) < 1e-7
