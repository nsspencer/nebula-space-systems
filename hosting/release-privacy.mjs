// Keep private observer files out of both release paths. Deliberately do
// not read the developer's observer, environment or browser preferences.
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';

export function publicObserver(value){
  const reference={label:'Greenwich',latitude:51.4779,longitude:-0.0015,heightKm:0.046,timeZone:'Europe/London'};
  if(!isDeepStrictEqual(value,reference))throw Error('Use the public Greenwich reference in observer.example.json. Keep local preferences in the browser.');
  return reference;
}

export async function readPublicObserver(){
  return publicObserver(JSON.parse(await readFile(new URL('../observer.example.json',import.meta.url))));
}

const privateData=[
  /(?:[A-Z]:[\\/]+Users[\\/]+|\/Users\/|\/home\/(?!runner\/work\/))[\w.-]+[\\/]/i,
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[a-zA-Z0-9]{36,}|github_pat_[a-zA-Z0-9_]{30,}|AKIA[A-Z0-9]{16})\b/,
  /(?:password|api[_-]?key|access[_-]?token|client[_-]?secret|secret[_-]?access[_-]?key)["']?\s*[:=]\s*["'][\w/+=.-]{12,}/i,
  /\bhttps?:\/\/(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/,
  /\bhttps?:\/\/[^\s/@:]{1,80}:[^\s/@]{1,120}@/i,
];

export function checkPublicFile(name,body){
  if(/(?:^|\/)(?:\.env(?:\..*)?|\.git|\.orbital-cache|publisher|observer\.json|lan\.local\.txt|[^/]+\.(?:pem|key|pfx|log|local\.json))(?:\/|$)/i.test(name))
    throw Error('Private file in public output');
  // Never log matched data, even in a private Actions run.
  if(body!=null&&privateData.some(pattern=>pattern.test(body)))throw Error('Review possible private data in '+name);
}
