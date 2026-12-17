import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const root = path.resolve('dist'), output = path.resolve('artifacts');
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
    const filename = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(root, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    const mime = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json' };
    response.setHeader('Content-Type', mime[path.extname(filename)] || 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1320, height: 940 });
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  const errors = [], missingRoutes = new Set();
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() === 404 && /\/(route_shinjuku|daiba_route)\.json$/.test(response.url())) missingRoutes.add(response.url());
  });
  // The route catalog allows absent city route files. Chromium may report an
  // aborted body after fetch reads their 404 headers without consuming a body.
  page.on('requestfailed', request => {
    if (!missingRoutes.has(request.url())) errors.push(request.url() + ': ' + request.failure()?.errorText);
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/?test`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  const ready = () => page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
    { timeout: 120000, polling: 100 });
  await ready();
  const reports = [];
  for (const mode of ['json', 'glb']) {
    await page.select('#map-type-select', mode);
    await ready();
    const report = await page.evaluate(() => {
      const game = window.game, stage = game.stage;
      const ensure = (condition, message) => { if (!condition) throw new Error(message); };
      const types = ['car', 'tree', 'streetlight', 'trafficLight'];
      const spawn = (type, x, z) => {
        if (type === 'tree') stage._createTree(x, z);
        else stage._createStreetProp(x, z, type);
        return stage.destructibles.at(-1);
      };
      const check = prop => {
        ensure(prop.hp === 0 && prop.group.parent === game.scene, `Missing wreck: ${prop.type}`);
        ensure(prop.group.children.length === 1 && prop.group.children[0].name === `patch17-wreck-${prop.type}`, `Wrong model: ${prop.type}`);
        return prop.group.children[0];
      };
      game._startGame('easy');
      const shots = types.map((type, index) => spawn(type, -20000 + index * 30, 0));
      const intact = shots.map(prop => prop.group.clone());
      const score = game.player.score, ammo = game.missileAmmo;
      for (const prop of shots) {
        const center = prop.group.children[0].getWorldPosition(game.player.mesh.position.clone());
        game.scene.updateMatrixWorld(true);
        game.player.raycaster.set(center.clone().add({ x: 0, y: 0, z: 20 }), center.clone().set(0, 0, -1));
        game._handleShoot();
        check(prop);
      }
      ensure(game.player.score === score + 4 * game.stageConfig.streetObjectScoreValue, 'Gun score changed');
      ensure(game.missileAmmo === ammo + 1 && game.destroyedObjectProgress === 1, 'Gun ammo reward changed');
      const blastProps = types.map((type, index) => spawn(type, -21000 + index * .5, 0));
      const impact = blastProps[0].group.position.clone(); impact.y += 4;
      game._detonateMissile({ mesh: new shots[0].group.constructor() }, impact);
      blastProps.forEach(check);
      ensure(game.player.score === score + 8 * game.stageConfig.streetObjectScoreValue, 'Rocket score changed');
      ensure(game.missileAmmo === ammo + 2 && game.destroyedObjectProgress === 2, 'Rocket ammo reward changed');
      game._detonateMissile({ mesh: new shots[0].group.constructor() }, impact);
      ensure(game.player.score === score + 8 * game.stageConfig.streetObjectScoreValue && game.missileAmmo === ammo + 2, 'Wrecks granted repeated rewards');
      const material = check(shots[0]).material;
      ensure([...shots, ...blastProps].every(prop => check(prop).material === material), 'Wreck material is not shared');
      for (const prop of shots) {
        const resource = check(prop).geometry;
        resource.addEventListener('dispose', () => { window.streetWreckDisposals = (window.streetWreckDisposals || 0) + 1; });
      }
      game._pauseGame();
      ensure(shots.every(prop => check(prop).parent === prop.group), 'Pause removed wrecks');
      game._resumeGame();
      window.streetWreckGallery = { intact, broken: shots.map(prop => prop.group.clone()), props: shots };
      return { mode: stage.config.mapType, gunDestroyed: shots.length, rocketDestroyed: blastProps.length,
        scoreGained: game.player.score - score, ammoGained: game.missileAmmo - ammo,
        models: shots.map(prop => ({ type: prop.type, triangles: check(prop).geometry.attributes.position.count / 3 })) };
    });
    reports.push(report);
    console.log(`PASS: ${mode} gun/rocket models, score, ammo, repeat hits and pause.`);
    if (mode === 'json') {
      await page.evaluate(() => window.game._restartGame());
      await ready();
      assert.equal(await page.evaluate(() => window.streetWreckDisposals), 4);
      assert.ok(await page.evaluate(() => window.game.stage.destructibles.every(prop => !prop.group.children.some(child => child.name.startsWith('patch17-wreck')))));
    }
  }
  // Night mode also generates off-road lamps, which use the same replacement.
  await page.evaluate(() => window.game._restartGame());
  await ready();
  await page.select('#patch4-lighting-mode', 'on');
  await ready();
  reports.push(await page.evaluate(() => {
    const game = window.game, stage = game.stage;
    const prop = stage.destructibles.find(item => item.hp > 0 && item.group.userData.patch4OffRoad);
    if (!prop) throw new Error('Night mode did not generate lamps');
    game.camera.position.copy(prop.group.userData.patch4Bulb.getWorldPosition(game.camera.position.clone()));
    game.renderer.render(game.scene, game.camera);
    const light = game.scene.children.find(child => child.name === 'patch4-local-lights').children
      .find(child => child.isPointLight && child.intensity > 0 && child.position.distanceTo(game.camera.position) < 1);
    if (!light) throw new Error('Test lamp was not illuminated');
    stage.damageAtPoint(prop);
    game.renderer.render(game.scene, game.camera);
    if (light.intensity !== 0 && light.position.distanceTo(game.camera.position) < 1) throw new Error('Broken lamp kept its light');
    if (prop.group.children[0].name !== 'patch17-wreck-streetlight' || prop.group.children[0].material.emissive.getHex() !== 0) throw new Error('Broken lamp glows');
    return { nightMode: true, offRoadLamp: true, brokenLampExtinguished: true };
  }));
  await page.evaluate(() => {
    const game = window.game, { intact, broken } = window.streetWreckGallery;
    const gallery = new game.scene.constructor();
    gallery.background = game.scene.background.clone().setHex(0x172128);
    for (const source of game.scene.children.filter(child => child.isAmbientLight || child.isDirectionalLight)) {
      const light = source.clone(); light.intensity = source.isAmbientLight ? 1.6 : 2.2; gallery.add(light);
    }
    const camera = new game.camera.constructor(40, 660 / 410, .1, 100);
    document.querySelectorAll('body > *').forEach(element => { if (element !== game.renderer.domElement) element.style.display = 'none'; });
    const label = (text, left, top, size) => {
      const element = document.createElement('div'); element.textContent = text;
      element.style.cssText = `position:fixed;left:${left}px;top:${top}px;color:#e3eef2;font:600 ${size}px sans-serif;pointer-events:none`;
      document.body.append(element);
    };
    label('Street objects — Normal model → Destroyed model', 24, 16, 24);
    game.renderer.setSize(1320, 940);
    game.renderer.setScissorTest(true);
    for (let i = 0; i < 4; i++) {
      if (i === 1) { camera.position.set(17, 16, 27); camera.lookAt(1.5, 6, 0); }
      else { camera.position.set(11, 8, 15); camera.lookAt(1.5, 2.3, 0); }
      camera.updateMatrixWorld(true);
      intact[i].position.set(-4, 0, 0); broken[i].position.set(4, 0, 0);
      intact[i].rotation.y = broken[i].rotation.y = -.15;
      const x = i % 2 * 660, y = i < 2 ? 460 : 0;
      game.renderer.setViewport(x, y, 660, 410); game.renderer.setScissor(x, y, 660, 410);
      gallery.add(broken[i]); game.renderer.render(gallery, camera);
      if (game.renderer.info.render.calls !== 1) throw new Error('A street wreck must render in one draw call');
      gallery.add(intact[i]); game.renderer.render(gallery, camera);
      gallery.remove(intact[i], broken[i]);
      label(['Car', 'Tree', 'Streetlight', 'Traffic light'][i], x + 24, i < 2 ? 76 : 536, 20);
      label('Normal', x + 180, i < 2 ? 106 : 566, 14);
      label('Destroyed', x + 410, i < 2 ? 106 : 566, 14);
    }
    game.renderer.setScissorTest(false);
  });
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: path.join(output, 'patch17-street-wrecks-preview.png') });
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'patch17-street-wrecks-verification.json'), JSON.stringify({ passed: true, reports, errors,
    optionalCityRoutesMissing: [...missingRoutes].map(url => new URL(url).pathname) }, null, 2) + '\n');
  console.log(JSON.stringify(reports, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
