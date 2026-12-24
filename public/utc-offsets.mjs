// Shared by IAU rotations and file readers. Offset history follows ERFA
// (see iau-series.mjs for attribution and licensing).
const DAY=86400000;
export const leaps=Object.freeze(['1972-01','1972-07','1973-01','1974-01','1975-01','1976-01','1977-01',
  '1978-01','1979-01','1980-01','1981-07','1982-07','1983-07','1985-07','1988-01',
  '1990-01','1991-01','1992-07','1993-07','1994-07','1996-01','1997-07','1999-01',
  '2006-01','2009-01','2012-07','2015-07','2017-01'].map(s=>Date.parse(s+'-01T00:00:00Z')));
const drift=[
  [1960,1,1.417818],[1961,1,1.422818],[1961,8,1.372818],[1962,1,1.845858],[1963,11,1.945858],
  [1964,1,3.24013],[1964,4,3.34013],[1964,9,3.44013],[1965,1,3.54013],[1965,3,3.64013],
  [1965,7,3.74013],[1965,9,3.84013],[1966,1,4.31317],[1968,2,4.21317],
].map(([y,m,base],i)=>[Date.UTC(y,m-1,1),base,...(i<3?[37300,.001296]:i<5?[37665,.0011232]:i<12?[38761,.001296]:[39126,.002592])]);
export function taiMinusUtc(ms){
  for(let i=leaps.length-1;i>=0;i--)if(ms>=leaps[i])return 10+i;
  for(let i=drift.length-1;i>=0;i--){
    const [epoch,base,mjd,rate]=drift[i];
    if(ms>=epoch)return base+(ms/DAY+40587-mjd)*rate;
  }
  throw new RangeError('UTC frame conversions begin in 1960.');
}
