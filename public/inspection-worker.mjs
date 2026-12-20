import {workerDispatcher} from './worker-protocol.mjs';
import {inspectFile} from './scenario-inspect.mjs';
self.onmessage=workerDispatcher({inspect:inspectFile});
