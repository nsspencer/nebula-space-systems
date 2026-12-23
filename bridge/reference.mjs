// Generate references from the exact Console registry used by Studio. No
// browsing, workspace introspection or filesystem reads during discovery.
import {commandCatalog,unitCatalog} from '../public/command-catalog.mjs';
import {transformSchema} from '../public/report-transform-schema.mjs';
import {scienceGuide} from '../public/science-contract.mjs';
export function publicReferences(){
  const {examples,exampleScenario,kinds,commands,requestSchema}=commandCatalog();
  const index=rows=>rows.map(({action,kind,description,mutates,example,setup})=>({
    id:action??kind,description,mutates,example,setup,
  }));
  return {
    ...Object.fromEntries(commands.map(r=>['commands/'+r.action,r])),
    ...Object.fromEntries(kinds.map(r=>['kinds/'+r.kind,r])),
    examples:{description:'Executable example projects. Use of_new in an empty branch, then of_commands preview and commit.',rows:examples.map(item=>({...item,scenario:{name:item.title,...exampleScenario}}))},
    kinds:{description:'Insertable object kinds with dependencies and examples. Query of_catalog kinds by ID for exact schema.',rows:index(kinds)},
    commands:{description:'Console actions, dependencies and examples. Query of_catalog commands by ID before editing.',rows:index(commands)},
    units:{description:'Unit symbols, dimensions and conversions.',rows:unitCatalog()},
    request:{description:'Workbench request fields and constraints.',schema:requestSchema},
    transforms:{description:'Typed formulas, joins, filtering, grouping and sorting with examples.',schema:transformSchema()},
    science:{description:'Custom analyses, typed data, operator approval and a reusable workflow v2 example.',...scienceGuide()},
  };
}
