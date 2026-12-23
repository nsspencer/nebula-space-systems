// Run the external MCP client's synthetic power case under the same Windows guard.
import {guardGraphics} from './guard-graphics.mjs';
guardGraphics(import.meta.url);
await import('../bridge/verify-sdk.mjs');
