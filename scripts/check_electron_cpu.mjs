// Check the actual packaged Electron app, without injecting rendering switches.
// The executable itself must select the CPU driver before creating any window.
import assert from 'node:assert/strict';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import puppeteer from 'puppeteer';

const executablePath = path.resolve(process.argv[2]
  || 'C:/dev/GBLD-release-dist-existing/win-unpacked/Aerial-Assault.exe');
const output = path.resolve('artifacts/electron-cpu');
await access(executablePath);
await mkdir(output, { recursive: true });
const errors = [];
const messages = [];
const results = [];
const electronEnv = { ...process.env };
delete electronEnv.ELECTRON_RUN_AS_NODE;
let browser;
let child;
try {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  // Windows Electron does not reliably forward Chromium's endpoint announcement
  // through stderr, so discover it over a loopback-only debugging connection.
  child = spawn(executablePath, [`--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1'], {
    env: electronEnv, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '', exitCode;
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-12000); });
  child.on('exit', code => { exitCode = code; });
  child.on('error', error => { stderr += error.message; exitCode = -1; });
  let endpoint;
  const deadline = Date.now() + 90000;
  while (!endpoint && Date.now() < deadline) {
    if (exitCode !== undefined) throw new Error(`Electron exited (${exitCode}): ${stderr}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`,
        { signal: AbortSignal.timeout(1000) });
      if (response.ok) endpoint = (await response.json()).webSocketDebuggerUrl;
    } catch {}
    if (!endpoint) await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(endpoint, `Electron debugging endpoint unavailable: ${stderr}`);
  browser = await puppeteer.connect({ browserWSEndpoint: endpoint });
  console.log('Connected to packaged Electron.');
  const target = await browser.waitForTarget(target => target.url().startsWith('assault://game/'),
    { timeout: 90000 });
  const page = await target.page();
  assert.ok(page, 'Packaged game page was not created');
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
    messages.push(message.text());
  });
  const ready = () => page.waitForFunction(() => window.game
    && !document.querySelector('[data-difficulty="easy"]').disabled,
  { timeout: 180000, polling: 100 });
  await page.waitForFunction(() => Boolean(window.game), { timeout: 60000, polling: 100 });
  const environment = await page.evaluate(() => {
    const renderer = window.game.renderer;
    const gl = renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return { userAgent: navigator.userAgent,
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      version: gl.getParameter(gl.VERSION), maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      nodeIntegration: typeof require !== 'undefined', viewport: [innerWidth, innerHeight],
      drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight] };
  });
  assert.match(environment.userAgent, /Electron\//, 'Must check Electron rather than Chrome');
  assert.match(environment.renderer, /SwiftShader/i, 'The executable must choose the CPU-only driver');
  assert.equal(environment.nodeIntegration, false);
  console.log(`CPU driver: ${environment.renderer}`);
  try { await ready(); } catch (error) {
    const state = await page.evaluate(() => ({
      mapError: window.game?.stage?._glbLoadError?.message,
      resources: performance.getEntriesByType('resource').map(entry => ({
        name: entry.name, duration: entry.duration, bytes: entry.decodedBodySize })),
      body: document.body.innerText.slice(-1500),
    }));
    throw new Error(JSON.stringify({ message: error.message, state, errors, messages }));
  }

  for (const mapType of ['json', 'glb']) {
    if (await page.$eval('#map-type-select', element => element.value) !== mapType) {
      await page.select('#map-type-select', mapType);
      await ready();
    }
    const before = await page.evaluate(() => {
      const game = window.game;
      return { buildings: game.stage._buildingBounds.length, ready: game.stage._ready,
        mapType: game.stageConfig.mapType, route: game.routeDefinition.id };
    });
    assert.equal(before.mapType, mapType);
    assert.ok(before.buildings > 700, 'Must load the full city data');
    await page.click('[data-difficulty="easy"]');
    await page.waitForFunction(() => window.game.state === 'playing'
      && window.game.player.railProgress > 0.0005, { timeout: 60000, polling: 100 });
    const launch = await page.evaluate(() => {
      const game = window.game, ammo = game.missileAmmo;
      game._fireMissile();
      return { ammoBefore: ammo, ammoAfter: game.missileAmmo,
        rockets: game.missiles.length, progress: game.player.railProgress };
    });
    assert.ok(launch.ammoBefore > 0);
    assert.equal(launch.ammoAfter, launch.ammoBefore - 1);
    assert.ok(launch.rockets > 0, 'Rocket must launch');
    await page.waitForFunction(progress => window.game.player.railProgress > progress,
      { timeout: 60000, polling: 100 }, launch.progress);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.game.state), 'paused');
    const render = await page.evaluate(() => {
      const game = window.game, gl = game.renderer.getContext();
      game.renderer.render(game.scene, game.camera);
      const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const colors = new Set();
      for (let i = 0; i < pixels.length; i += 64) {
        colors.add(`${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`);
      }
      return { contextLost: gl.isContextLost(), error: gl.getError(),
        colors: colors.size, drawCalls: game.renderer.info.render.calls,
        triangles: game.renderer.info.render.triangles, progress: game.player.railProgress };
    });
    assert.equal(render.contextLost, false);
    assert.equal(render.error, 0, 'Software WebGL must render without errors');
    assert.ok(render.colors > 10, 'Rendered canvas must contain the scene');
    assert.ok(render.drawCalls > 0 && render.triangles > 0);
    await page.screenshot({ path: path.join(output, `${mapType}.png`) });
    results.push({ ...before, launch, render, pause: true });
    console.log(`${mapType}: full city rendering, flight, rocket and pause passed.`);
    if (mapType === 'json') {
      await page.evaluate(() => window.game._restartGame());
      await ready();
    }
  }
  assert.deepEqual(errors, []);
  const report = { executablePath, environment, results, errors,
    scope: 'CPU-only packaged rendering, full JSON/GLB loading, flight, rocket launch and pause; not a physical GPU-less PC or FPS benchmark.' };
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  try { await browser?.close(); } finally {
    if (child && child.exitCode === null) child.kill();
  }
}
