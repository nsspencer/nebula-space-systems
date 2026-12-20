"""Check both Meridian GUI exports against Orekit. Standard library only.

Run from the project root using python validation/meridian-csv.py.
The saved CSVs include only coverage and longest gap. No other metrics are
inferred from those columns. Other columns in the reference are sanity
checked here and compared directly by the separate application comparison.
"""
import csv
import json
from math import cos, fsum, isfinite, radians
from pathlib import Path

HERE = Path(__file__).resolve().parent
INPUTS = HERE.parent / 'output' / 'Meridian'
N = 180 * 360
DURATION = 86400


def require(ok, message):
    if not ok:
        raise ValueError(message)


def number(row, key):
    value = float(row[key])
    require(isfinite(value), f'Nonfinite value in {key}')
    return value


def check(path, ref, level):
    expected = ref['sampled'][str(level)]
    require(len(expected) == N, f'{path.name}: incomplete reference')
    seen = set()
    weights, weighted, relative = [], [], []
    err_pct = err_gap = 0.
    reached = passes = revisited = 0
    with path.open(encoding='utf-8-sig', newline='') as stream:
        for line, row in enumerate(csv.DictReader(stream), 2):
            where = f'{path.name} row {line}'
            require(row['type'] == 'cell' and number(row, 'height_km') == 0, f'{where}: grid type or height')
            require(row['start_utc'] == '2026-11-01T00:00:00.000Z' and row['end_utc'] == '2026-11-02T00:00:00.000Z',
                    f'{where}: inconsistent time span')
            lat, lon = number(row, 'latitude_deg'), number(row, 'longitude_deg')
            y, x = lat + 89.5, lon + 179.5
            require(x.is_integer() and y.is_integer() and 0 <= y < 180 and 0 <= x < 360, f'{where}: invalid cell')
            i = int(y*360+x)
            require(i not in seen, f'{where}: duplicate cell')
            seen.add(i)
            pct, longest, mean, p95, count, peak, first = expected[i]
            require((peak >= level) == (count > 0) == (pct > 0) == (first is not None),
                    f'{where}: reference threshold inconsistency')
            require((mean is None) == (p95 is None) == (count < 2), f'{where}: invalid revisit nulls')
            require((longest == DURATION) == (count == 0), f'{where}: uncovered cell must have full gap')
            if count:
                require(0 <= first <= longest <= DURATION*(1-pct/100) + 1e-7, f'{where}: gap bounds')
                # Account for both edge gaps, including access at t=0 or through t=end.
                trailing = DURATION - first - DURATION*pct/100 - (mean or 0)*(count-1)
                require(-1e-7 <= trailing <= longest + 1e-7, f'{where}: invalid final gap')
                if count == 1:
                    require(abs(longest-max(first, trailing)) < 1.e-7, f'{where}: single-pass gap')
            if count > 1:
                require(0 < mean <= longest and 0 < p95 <= longest, f'{where}: internal gap bounds')
            reached += count > 0
            passes += count
            revisited += count > 1
            actual = number(row, 'Time covered (%)')
            gap = number(row, 'Longest gap (s)')
            err_pct, err_gap = max(err_pct, abs(actual-pct)), max(err_gap, abs(gap-longest))
            require(abs(actual-pct) < 1e-9 and gap == longest, f'{where}: ({actual}, {gap}) vs ({pct}, {longest})')
            # Equal latitude bands have area proportional to cos(center). Check
            # the exported weights independently, allowing for decimal rounding.
            area = number(row, 'area_km2')
            require(area > 0, f'{where}: invalid area')
            relative.append(cos(radians(lat)))
            weights.append(area)
            weighted.append(actual*area)
    require(len(seen) == N, f'{path.name}: missing cells')
    area_scale = fsum(weights) / (360 * fsum(cos(radians(y-89.5)) for y in range(180)))
    require(max(abs(a-area_scale*w) for a,w in zip(weights, relative)) < 1.e-6, f'{path.name}: incorrect grid areas')
    summary = ref['summary'][str(level)]
    average = fsum(weighted) / fsum(weights)
    require(abs(average-summary['meanCoveragePct']) < 1e-8, f'{path.name}: weighted coverage')
    require((reached, passes, revisited) == (summary['locationsReached'], summary['qualifiedPasses'],
            summary['locationsWithRevisits']), f'{path.name}: incorrect counts')
    print(f'{level}+ satellites, {len(seen):,} cells, area-weighted mean {average:.12f}%, '
          f'max absolute error {err_pct:.3g} percentage points and {err_gap:g} s')


if __name__ == '__main__':
    reference = json.loads((HERE/'meridian-reference.json').read_text(encoding='utf8'))
    require(reference['columns'] == ['coveragePct', 'longestGapS', 'meanRevisitS', 'p95RevisitS',
           'passes', 'maxSimultaneous', 'firstAccessS'], 'Unexpected reference columns')
    for k, name in enumerate(['one-or-more.csv', 'two-or-more.csv'], 1):
        check(INPUTS/name, reference, k)
