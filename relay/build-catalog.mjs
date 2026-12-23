// Resolve the Studio registry at build time. No mission code, local data,
// network adapters or page assets belong in the Worker or LAN relay.
import {writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {automationTools} from '../public/automation-tools.mjs';
import {publicReferences} from '../bridge/reference.mjs';
const registry=automationTools();
const fingerprint=createHash('sha256').update(JSON.stringify(registry)).digest('base64url');
const guides={...publicReferences(),
  start:{description:'Studio permissions and safe editing',
    calls:[{name:'of_status',arguments:{}},{name:'of_live',arguments:{}},{name:'of_catalog',arguments:{section:'examples',detail:'summary'}}],
    edits:'Inspect grants and current revision before writing. Preview commands before committing. On interruption or a stale edit, reread the mission before proceeding.'},
  evidence:{description:'Mission data and analysis quality checks',
    chain:['of_catalog','of_commands','of_orbit_check','of_run','of_wait','of_results','of_query','of_validate','of_precision','of_compare'],
    checks:['Verify epochs, frames, provenance, units and applicability.','Inspect job.current and data quality. Keep unavailable data distinct from zero.']}
};
await writeFile(new URL('./catalog.generated.json',import.meta.url),
  JSON.stringify({registry,fingerprint,guides}));
