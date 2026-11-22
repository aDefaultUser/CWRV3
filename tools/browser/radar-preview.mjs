import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const url = process.env.CWRV3_URL ?? 'https://cwrv3.pytn.lol/';
const imageWidth = 1200, imageHeight = 630;
const maxFrames = 30;
// Full Chromium uses SwiftShader on runners without a physical GPU.
const browser = await chromium.launch({
  channel: 'chromium',
  executablePath: process.env.CWRV3_CHROME,
  headless: process.platform !== 'linux',
  args: process.platform === 'linux'
    ? [
      '--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader',
      '--use-angle=swiftshader', '--use-vulkan=swiftshader', '--enable-features=Vulkan',
      '--ozone-platform=x11', '--disable-vulkan-surface',
    ]
    : ['--enable-unsafe-webgpu'],
});

const dir = await mkdtemp(join(resolve(tmpdir()), 'cwrv3-radar-'));
let scans, path;
try {
  const page = await browser.newPage({ viewport: { width: imageWidth, height: imageHeight } });
  await page.addInitScript(() => {
    const settings = {
      'layerState.NationalRadarOn': true,
      'layerState.NationalRadarIdx': 0,
      'layerState.NationalRadarPrecipTyped': false,
      'layerState.RasterDataTemporalInterpolation': false,
      'layerState.SatelliteOn': false,
      'ext.layerState.LoopLength': 6,
      'config.defaultCameraPt': [-96, 38.4, 186, 0],
      'config.terrainOceanWaterLightWave': false,
      'ext.config.alertsOn': false,
    };
    for (const [id, value] of Object.entries(settings)) localStorage.setItem(`cwrv3.setting/${id}`, JSON.stringify(value));
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // Give the actual globe canvas the entire capture viewport.
  await page.addStyleTag({ content: `
    #titlebar, #headbar, #statusbar, #sidebar, #barbtn, #overlay { display: none !important; }
    #app { grid-template-rows: 1fr; }
  ` });
  scans = await (await page.waitForFunction((limit) => {
    const failure = document.body.innerText.startsWith('CWRV3 could not start.');
    if (failure) throw new Error(document.body.innerText);
    const app = window.cwrv3app;
    if (!app) return false;
    const radar = app.layers.get('nationalRadar');
    const tiles = app.layers.get('basemap');
    if (radar.status.state !== 'ready' || Date.now() - radar.status.newestMs > 20 * 60_000 || tiles.img.loaded < 12) return false;
    const counts = radar.store.counts();
    if (counts.ready < limit && counts.pending + counts.loading > 0) return false;
    return radar.store.ready().slice(-limit).map(({ t }) => t);
  }, maxFrames, { timeout: 90_000 })).jsonValue();
  if (scans.length < 2) throw new Error('At least two ready radar scans are needed for an animated preview');
  await page.evaluate(() => {
    const { app, timeline } = window.cwrv3bench;
    const { renderer } = app;
    // Drive frames directly so software WebGPU does not queue the interactive redraws between captures.
    app.loop = () => {};
    renderer.layers = renderer.layers.filter(({ id }) => ['basemap', 'nationalRadar', 'gis'].includes(id));
    renderer.setSampleCount(1);
    renderer.flashRow = 0;
    timeline.play(false);
  });
  const panel = page.locator('#drawpanel');
  for (const [i, scan] of scans.entries()) {
    await page.evaluate(async (t) => {
      const { app, timeline } = window.cwrv3bench;
      timeline.t = t;
      app.renderer.frame();
      await app.renderer.gpu.device.queue.onSubmittedWorkDone();
    }, scan);
    await panel.screenshot({ path: join(dir, `frame-${String(i).padStart(3, '0')}.png`) });
    if ((i + 1) % 10 === 0) console.log(`Captured ${i + 1}/${scans.length} radar frames`);
  }
  const latest = scans.at(-1);
  path = resolve(process.env.CWRV3_PREVIEW_OUTPUT ?? tmpdir(), `cwrv3-globe-${latest}.gif`);
  await promisify(execFile)('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-filter_complex_threads', '2', '-y', '-framerate', '10', '-i', join(dir, 'frame-%03d.png'),
    '-filter_complex', 'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
    '-loop', '0', path,
  ]);
  console.log(`Rendered ${scans.length} CWRV3 globe frames through ${new Date(latest).toISOString()} (${path})`);
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}

if (process.argv.includes('--publish')) {
  const upload = new URL('/radar-preview', url);
  const oidc = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  oidc.searchParams.set('audience', upload.href);
  const identity = await fetch(oidc, { headers: { authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
  if (!identity.ok) throw new Error(`GitHub OIDC returned HTTP ${identity.status}`);
  const { value } = await identity.json();
  const result = await fetch(upload, {
    method: 'POST',
    headers: { authorization: `Bearer ${value}`, 'content-type': 'image/gif', 'x-radar-scan': String(scans.at(-1)) },
    body: await readFile(path),
  });
  if (result.status !== 204) throw new Error(`Radar preview upload returned HTTP ${result.status}: ${await result.text()}`);
  console.log(`Published ${new URL(`/radar-preview/${scans.at(-1)}.gif`, url)}`);
}
