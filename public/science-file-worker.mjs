import {workerDispatcher} from './worker-protocol.mjs';
import {exchangeTask} from './science-codecs.mjs';
self.onmessage=workerDispatcher({exchange:exchangeTask});
