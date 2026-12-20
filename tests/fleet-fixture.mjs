import * as satellite from 'satellite.js';
import {largeFleet as scenario} from '../public/fleet-fixture.mjs';
export {shells,fleetSize} from '../public/fleet-fixture.mjs';
export const largeFleet=()=>scenario(satellite);
