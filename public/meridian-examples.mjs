// These example IDs are the complete list of annual data published on the LAN.
export const annualExamples=Object.freeze({
  'meridian-year':'array-design',
  'meridian-year-small':'array-small',
  'meridian-year-shared':'annual',
  'meridian-year-reserved':'reserved',
  'meridian-year-terrain':'array-year'
});
export function annualExampleForName(name){
  return Object.keys(annualExamples).find(id=>'Meridian · '+annualExamples[id]===name);
}
