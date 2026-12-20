"""Monthly matched-position sensitivity to the field used with AE8 MAX and AP8 MIN.
Run node validation/radiation-field.mjs first. No AE9/AP9 solver is invoked.
AFRL-RV-PS-TR-2014-0014, Table 1 and §4 motivate the alternatives. They are
controlled variations using IRBEM, not the internal implementation of IRENE.
"""
import csv
from datetime import date
import json
import os
from pathlib import Path
import runpy

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache/radiation'
os.environ.setdefault('SPACEPY', str(CACHE))
belts = runpy.run_path(str(ROOT / 'validation/radiation-belts.py'))
dose = runpy.run_path(str(ROOT / 'validation/radiation-transport.py'))['reference']
NT = belts['NT']
ENERGIES = belts['electronMeV'], belts['protonMeV']
# (case label, internal model, external model, fixed field year, annual W drift)
FIELDS = [
    ('JC', 2, 0, None, 0),
    ('IGRF', 0, 0, None, 0),
    ('IGRF OPQ77', 0, 5, None, 0),
    ('IGRF 1962 OPQ77', 0, 5, 1962, 0),
    ('IGRF 1962 OPQ77 drift', 0, 5, 1962, 0.3),
]


def trace(points, internal, external, fixed_year, drift):
    # IRBEM options[1]=0 updates IGRF at the midpoint of each field year.
    options = np.array([0, 0, 3, 0, internal], dtype=np.int32)
    fields = []
    for i in range(0, len(points), NT):
        year, month, ut, lat, lon, altitude, weights = points[i:i+NT].T
        n = len(year)
        # A westward displacement compares today's point against an easterly
        # longitude in the historical map. The physical trajectory stays fixed.
        if drift:
            lon = (lon + drift * (year - fixed_year) + 180) % 360 - 180
        coords = belts['coordinates'](lat, lon, altitude)
        field_year = coords[0][:n]
        field_year[:] = year if fixed_year is None else fixed_year
        coords[1][:n] = [date(int(y), int(m), 1).timetuple().tm_yday
                         for y, m in zip(field_year, month)]
        coords[2][:n] = ut
        out = np.empty((6, NT))
        belts['native'](belts['lib'].make_lstar1, n, external, options, 0,
                        *coords, np.zeros((NT, 25)), *out)
        # Match IRBEM fly_in_nasa_aeap1. Negative L denotes atmospheric loss.
        # Invalid field-line values are masked before arithmetic, never filled
        # with a plausible-looking spectrum or reweighted onto valid points.
        shell, local = np.abs(out[[0, 2], :n])
        valid = (shell > 0) & (shell < 1e10) & (local > 0) & (local < 1e10)
        fields.append((shell, local, valid))
    return tuple(np.concatenate(parts) for parts in zip(*fields))


def evaluate(points, field, common):
    shell, local, valid = field
    # Calculate totals both before and after intersecting valid field lines.
    # In either case each retained sample carries its original time weight.
    weights = points[valid, 6]
    shell = shell[valid]
    ratio = np.maximum(1, local[valid] * shell**3 / 31165.3)
    incident, paired = [], []
    for model in (2, 3):
        flux = belts['spectra'](model, ratio, shell)
        incident.append(weights @ flux)
        paired.append((weights * common[valid]) @ flux)
    return transport(incident), transport(paired)


def transport(incident):
    result = dose([2.54], *zip(ENERGIES, incident), geometry='sphere')[0]
    if not np.isfinite(result['total']) or result['total'] <= 0:
        raise ValueError('Unexpected transport result')
    # The transport helper returns full-sphere rad(Si). Report native 2π krad.
    return {k: v/2000 for k, v in result.items()}


def study():
    rows = []
    for case in json.loads((CACHE / 'field-tracks.json').read_text(encoding='utf8')):
        points = np.asarray(case['track'])
        days = (date.fromisoformat(case['until']) - date.fromisoformat(case['from'])).days
        if points[:, 6].sum() != days*86400:
            raise ValueError('Incomplete exposure weights')
        fields = {label: trace(points, *args) for label, *args in FIELDS}
        common = np.logical_and.reduce([v[2] for v in fields.values()])
        for label, field in fields.items():
            missing = int((~field[2]).sum())
            q, paired = evaluate(points, field, common)
            if label == 'JC':
                baseline, base_common = q['total'], paired['total']
            rows.append(dict(mission=case['mission'], start=case['from'], end_exclusive=case['until'],
                             step_s=case['step'], samples=len(points), days=days,
                             field=label, invalid_field_samples=missing, shield_mm=2.54,
                             electron_kradSi=q['electron'], brems_kradSi=q['brems'],
                             proton_kradSi=q['proton'], total_2pi_kradSi=q['total'],
                             change_from_JC_percent=100*(q['total']/baseline-1),
                             common_samples=int(common.sum()),
                             common_2pi_kradSi=paired['total'],
                             common_change_from_JC_percent=100*(paired['total']/base_common-1)))
            print(case['mission'], label, round(q['total'], 6), 'krad(Si)', flush=True)
    output = ROOT / 'output/Radiation/field.csv'
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('w', encoding='utf8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]), lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


if __name__ == '__main__':
    study()
