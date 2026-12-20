import { createWriteStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { start } from './server.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const output = join(root, 'output');
const preview = process.argv.includes('--preview');
const size = { width: 1920, height: 1080 };
const fps = 24;
const seconds = 20;
const speed = 24;
const startArg = process.argv.find(argument => argument.startsWith('--time='));
const startTime = startArg ? Date.parse(startArg.slice(7)) : Date.now();
if (!Number.isFinite(startTime)) throw new Error('Use an ISO timestamp for --time=');

await fs.mkdir(output, { recursive: true });
const app = await start({ port: 0, offline: true, host: '127.0.0.1' });
let browser;
let encoder;

try {
  const paths = [
    process.env.CHROME_PATH,
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].filter(Boolean);
  let executablePath;
  for (const path of paths) {
    if (await fs.access(path).then(() => true, () => false)) { executablePath = path; break; }
  }
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
  const devtools = await page.context().newCDPSession(page);
  page.on('pageerror', error => console.error(error.message));
  await page.goto(`${app.url}/?film`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.orbitalFilm), { timeout: 20000 });
  const first = await page.evaluate(time => window.orbitalFilm.renderAt(time), startTime);
  if (!first.total) throw new Error('The recording needs orbital elements. Start the live app or restore the bundled catalog.');
  console.log(`Recording ${new Date(startTime).toISOString()} · ${first.above} above horizon · ${first.total} catalog objects`);
  const cover = await devtools.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await fs.writeFile(join(output, 'orbital-field.png'), Buffer.from(cover.data, 'base64'));
  if (!preview) {
    const temporary = join(output, 'orbital-field-rendering.mp4');
    const filename = join(output, 'orbital-field.mp4');
    const log = createWriteStream(join(output, 'render.log'));
    encoder = spawn(ffmpeg.path, [
      '-hide_banner', '-loglevel', 'warning', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-vcodec', 'mjpeg', '-i', 'pipe:0',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'fast', '-movflags', '+faststart', temporary,
    ], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    encoder.stderr.pipe(log);
    const completion = once(encoder, 'close');
    let writeError;
    encoder.stdin.on('error', error => { writeError = error; });
    for (let index = 0; index < fps * seconds; index += 1) {
      if (index) await page.evaluate(time => window.orbitalFilm.renderAt(time), startTime + index * speed * 1000 / fps);
      const frame = await devtools.send('Page.captureScreenshot', { format: 'jpeg', quality: 94, fromSurface: true });
      if (writeError) throw writeError;
      if (!encoder.stdin.write(Buffer.from(frame.data, 'base64'))) {
        await Promise.race([once(encoder.stdin, 'drain'), completion.then(([code]) => { throw new Error(`Video encoder stopped with code ${code}`); })]);
      }
      if ((index + 1) % (fps * 4) === 0) console.log(`Rendered ${(index + 1) / fps}s of ${seconds}s`);
    }
    encoder.stdin.end();
    const [code] = await completion;
    if (code !== 0) throw new Error(`Video encoder exited with code ${code}. See output/render.log.`);
    await fs.rename(temporary, filename);
    console.log(filename);
  }
} finally {
  if (encoder && encoder.exitCode === null) encoder.kill();
  if (browser) await browser.close();
  await app.close();
}
