"""Independent field, spectra and silicon transport for the Studio midpoint tracks."""
import json
from pathlib import Path
import runpy

import numpy as np
import spacepy

here = Path(__file__).resolve().parent
belts = runpy.run_path(str(here / 'radiation-belts.py'))
transport = runpy.run_path(str(here / 'radiation-transport.py'))['reference']
inputs = json.loads((here.parent / '.orbital-cache/radiation/walker-input.json').read_text())
result = {'spacepy': spacepy.__version__, 'cases': {}}

for name, data in inputs.items():
    lat, lon, h, dt = np.array(data).T
    shell = belts['field'](lat, lon, h, 2)[0]
    spectra = belts['fly'](lat, lon, h, 'worst')
    def dose(mask, geometry='sphere'):
        args = {k: (belts[k+'MeV'], (dt*mask) @ flux) for k, flux in spectra.items()}
        return transport([2.54], geometry=geometry, **args)[0]

    assert np.all(np.isfinite(shell) & (shell < 1.e10))
    values = {'outsideBoth': int(np.count_nonzero((shell > 12) | (shell < 1))),
              'sphere': dose(1)}
    if name in ('A1', 'LEO'):
        for g in ('slab', 'semi'):
            values[g] = dose(1, g)
    if name == 'LEO':
        # Broad geographic control box, not a contour definition.
        box = (lat > -50) & (lat < 0) & (lon > -100) & (lon < 40)
        values['protonInBox'] = dose(box)['proton']
    else:
        values['electronBelowL5'] = dose(shell < 5)['electron']
    print(name, values)
    result['cases'][name] = values

(here / 'radiation-walker.json').write_bytes((json.dumps(result, indent=2)+'\n').encode('utf8'))
