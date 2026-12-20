"""Pin daily inputs from the same Earth orientation and CSSI archive as the Orekit checks."""
from pathlib import Path
from datetime import date, datetime, timezone, timedelta
import runpy
import json
import sys

HERE = Path(__file__).resolve().parent
tools = runpy.run_path(str(HERE/'advanced-orekit.py'))
utc, start = tools['UTC'], date(2024, 3, 1)
sw, eop, equinox = tools['SW'], tools['EOP'], tools['EQUINOX']
arc = tools['Constants'].ARC_SECONDS_TO_RADIANS

def day(d):
    return tools['AbsoluteDate'](d.isoformat()+'T00:00:00',utc)

def environment(d):
    t = day(d)
    p = eop.getPoleCorrection(t)
    psi, eps = equinox.getEquinoxNutationCorrection(t)
    # getDailyFlux returns the PREVIOUS day's measured index. Only values
    # stamped on d are stored here, with no forward-looking centered means.
    return dict(ms=int(datetime.fromisoformat(d.isoformat()).replace(tzinfo=timezone.utc).timestamp()*1000),
                ut1=eop.getUT1MinusUTC(t),x=p.getXp()/arc,y=p.getYp()/arc,
                dpsi=psi/arc,deps=eps/arc,flux=sw.getDailyFlux(t.shiftedBy(86400.)),ap=sw.getAp(t)[0])

if '--june' in sys.argv:
    rows = [environment(date(2024,6,10)+timedelta(days=n)) for n in range(-90,0)]
    (HERE/'inputs/truth-june-environment.json').write_text(json.dumps(rows,separators=(',',':'))+'\n')
    sys.exit(0)
rows = [environment(start.replace(year=year)+timedelta(days=n)) for year in (2019,2024) for n in range(-90,36)]
(HERE/'inputs/truth-environment.json').write_text(json.dumps(rows,separators=(',',':'))+'\n')
# Hindsight-only weather for a separate sensitivity experiment. Never used
# by forecast.mjs. The centered mean contains later observations.
observed = []
for year in (2019,2024):
    for offset in range(34):
        d=start.replace(year=year)+timedelta(days=offset)
        t=day(d)
        observed.append([environment(d)['ms'],sw.getDailyFlux(t),sw.getAverageFlux(t),sw.getAp(t)[0],'OBS'])
(HERE/'inputs/realized-weather.json').write_text(json.dumps(observed,separators=(',',':'))+'\n')
print('Pinned',len(rows),'daily rows')
