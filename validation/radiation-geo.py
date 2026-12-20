"""Probe the published GEO dose using only peak flux to select longitude.

Run from the project root with NumPy and SpacePy 0.8.0. The separate
validation/radiation-sensitivity.mjs covers the built-in, static field.
Table 3 of https://doi.org/10.1002/2017SW001612 supplies the >1 MeV
peak and a separate dose value. The article did not specify longitude.
This is a sensitivity study using native IRBEM, not an IRENE execution.
"""
import calendar
import csv
import datetime as dt
from pathlib import Path
import runpy
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
api = runpy.run_path(str(ROOT / 'validation/radiation-belts.py'))
reference = runpy.run_path(str(ROOT / 'validation/radiation-transport.py'))['reference']
nt = api['NT']
native, lib = api['native'], api['lib']
lo, hi = 455_000., 465_000.  # publication precision of 0.46e6 /cm²/s
fields = ['IGRF at date', 'IGRF 1962', 'IGRF 1962 + shift']


def scan(longitudes, model, days, step):
    # Each representative day receives its fraction of the month. All
    # longitude comparisons share identical UT and calendar quadrature.
    times = []
    for year in [2016, 2017]:
        for month in range(1, 13):
            count = calendar.monthrange(year, month)[1]
            for day in days:
                date = dt.date(year, month, day)
                magnetic = date if model == fields[0] else date.replace(year=1962)
                shift = .3*(year-1962) if model == fields[2] else 0.
                for ut in np.arange(step/2, 86400., step):
                    times.append((magnetic.year, magnetic.timetuple().tm_yday,
                                  ut, count*step/len(days), shift))
    year, doy, utc, weights, shift = np.array(times).T
    assert weights.sum() == 731*86400
    limit = min(10000, nt)
    rows = []
    for longitude in longitudes:
        all_l, all_ratio, above = [], [], []
        for i in range(0, len(times), limit):
            sl = slice(i, i+limit)
            n = len(year[sl])
            lon = ((longitude+shift[sl])+180) % 360-180
            coord = api['coordinates'](np.zeros(n), lon, np.full(n, 35786.))
            coord[0][:n], coord[1][:n], coord[2][:n] = year[sl], doy[sl], utc[sl]
            out = np.empty((6, nt))
            # KEXT 5 is OPQUIET. The last option 0 selects IGRF.
            native(lib.make_lstar1, n, 5, np.array([0,0,3,0,0], np.int32),
                   0, *coord, np.zeros((nt,25)), *out)
            L, B = np.abs(out[[0,2], :n])
            assert np.all((L > 1.2) & (L < 12)) and np.all((B > 0) & (B < 1e5))
            ratio = np.maximum(1., B*L**3/31165.3)
            energy = np.zeros((25,2)); energy[0,0] = 1.
            flux = np.empty((25,nt))
            native(lib.get_ae8_ap8_flux,n,2,3,1,energy,api['pad'](ratio),api['pad'](L),flux)
            assert np.all(flux[0,:n] > 0)
            above.append(flux[0,:n].max())
            all_l.append(L); all_ratio.append(ratio)
        peak = max(above)
        row = dict(field=model+' / OPQUIET', longitude_east=longitude,
                   samples=len(times), peak_e_above_1=peak, matches=lo<=peak<hi,
                   electron_hemisphere_kradSi='', dose_delta_pct='')
        # Do not pick a candidate on dose. Hold it out until the independent
        # integral flux criterion passes at the finer cadence.
        if row['matches'] and len(days)>1:
            spectra = api['spectra'](2,np.concatenate(all_ratio),np.concatenate(all_l))
            electron = (api['electronMeV'],weights @ spectra)
            dose = reference([2.54],electron)[0]['total']/2000  # full sphere rad to hemisphere krad
            row.update(electron_hemisphere_kradSi=dose, dose_delta_pct=100*(dose/89.58-1))
        rows.append(row)
    return rows


def main():
    rows = []
    for field in fields:
        # Scan all meridians every 5 degrees. Refine every interval that
        # touches or crosses the reference band, plus its neighbors.
        coarse = scan(range(-180,180,5),field,[15],3600)
        rows.extend(coarse)
        candidates = set()
        for a,b in zip(coarse,coarse[1:]+coarse[:1]):
            x,y = sorted([a['peak_e_above_1'],b['peak_e_above_1']])
            if y >= lo-5000 and x < hi+5000:
                candidates.update((a['longitude_east']+j+180)%360-180 for j in range(-1,7))
        peaks = [r['peak_e_above_1'] for r in coarse]
        print(field,'coarse peak bounds',min(peaks),max(peaks),'fine sites',len(candidates),flush=True)
        fine = scan(sorted(candidates),field,[5,15,25],1800)
        rows.extend(fine)
        for row in fine:
            if row['matches']:
                print(row,flush=True)
    output = ROOT / 'output/Radiation/geo.csv'
    output.parent.mkdir(exist_ok=True,parents=True)
    with output.open('w',newline='') as f:
        writer = csv.DictWriter(f,fieldnames=rows[0])
        writer.writeheader()
        writer.writerows(rows)


if __name__ == '__main__':
    main()
