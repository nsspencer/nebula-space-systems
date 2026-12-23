// Packaging machine only. The Windows launcher has no Node or npm dependency.
import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {copyFile,mkdir,readFile} from 'node:fs/promises';
import {assemble,verify,personalPolicy} from './disconnected.mjs';
import {shaFile} from './disconnected-pack.mjs';

const {values}=parseArgs({options:{out:{type:'string'},pack:{type:'string'},digest:{type:'string'},zip:{type:'boolean'}}});
if(process.platform!=='win32')throw Error('Build the portable Windows launcher on Windows with .NET Framework 4.8.');
const compiler=join(process.env.SystemRoot,'Microsoft.NET','Framework','v4.0.30319','csc.exe');
const src=resolve('hosting/portable');
const out=resolve(values.out??'output/Nebula-Portable');
const site=join(out,'site'), exe=join(out,'Start Nebula.exe');
await mkdir(resolve(out,'..'),{recursive:true});
await mkdir(out); // Fail closed on an existing bundle. No in-place changes.
const receipt=await assemble({...values,out:site,personal:true});
await verify(site,receipt.sha256,'site');
const settings=await readFile(join(site,'www','agent-settings.mjs'),'utf8');
if(settings!=='export const agentSettings='+JSON.stringify(personalPolicy())+';\n')
  throw Error('Portable launchers require the unmodified personal policy.');
execFileSync(compiler,[
  '/nologo','/langversion:5','/codepage:65001','/target:winexe','/optimize+','/warnaserror+',
  '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll',
  '/win32manifest:'+join(src,'launcher.manifest'),'/resource:'+join(site,'SHA256SUMS')+',PersonalIndex',
  '/out:'+exe,...['Launcher','PortableSite','LoopbackServer'].map(file=>join(src,file+'.cs'))
],{windowsHide:true,stdio:'inherit'});
await copyFile(join(src,'Read me.txt'),join(out,'Read me.txt'));
console.log({out,launcherSha256:await shaFile(exe),site:receipt});
if(values.zip){
  const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  execFileSync(shell,['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; "+
    "[IO.Compression.ZipFile]::CreateFromDirectory($env:NSS_OUTPUT,($env:NSS_OUTPUT + '.zip'),[IO.Compression.CompressionLevel]::Fastest,$false)"],
    {windowsHide:true,stdio:'inherit',env:{...process.env,NSS_OUTPUT:out}});
  console.log({archive:out+'.zip',sha256:await shaFile(out+'.zip')});
}
