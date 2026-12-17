import assert from 'node:assert/strict';
import { createServer } from 'vite';
import puppeteer from 'puppeteer';

const server = await createServer({ configFile: false, optimizeDeps: { entries: ['src/main.js'] }, server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await page.goto(server.resolvedUrls.local[0] + '?test', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.game, { timeout: 120000 });
  const result = await page.evaluate(() => {
    const game = window.game;
    const select = document.querySelector('[data-patch25-fov]');
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    check(select, 'config selector exists');
    check([...select.options].map(o => o.value).join() === '1,1.2,1.5,2,2.5', 'all multipliers');
    game.ui.showConfigScreen(true);
    check(select.getBoundingClientRect().height > 0, 'config selector visible');
    for (const difficulty of ['tutorial', 'easy', 'hard', 'hell']) {
      game.difficulty = difficulty;
      game.help.setSettingsDifficulty(difficulty);
      check(select.value === '1.5', 'default ' + difficulty);
      for (const multiplier of [1, 1.2, 1.5, 2, 2.5]) {
        select.value = String(multiplier);
        select.dispatchEvent(new Event('change'));
        game._animate();
        for (const base of [60, 95]) {
          game.camera.fov = base;
          game.camera.updateProjectionMatrix();
          const effective = Math.min(170, base * multiplier);
          check(game.camera.fov === base, 'base preserved');
          check(game.camera.patch25EffectiveFov === effective, 'effective FOV');
          check(Math.abs(game.camera.projectionMatrix.elements[5] - 1 / Math.tan(effective * Math.PI / 360)) < 1e-9, 'projection matches');
        }
      }
    }
    check(JSON.parse(localStorage.getItem('aerial-assault-patch25-fov')).hell === 2.5, 'saved');
    return true;
  });
  assert.equal(result, true);
  // Re-import the patch in a fresh document without loading city assets again.
  await page.goto(server.resolvedUrls.local[0] + 'package.json');
  const saved = await page.evaluate(async () => {
    document.body.innerHTML = '<div id="config-screen"><div id="help-settings"></div></div>';
    await import('/src/Patch25.js');
    const { Help } = await import('/src/Help.js');
    const help = new Help(() => {});
    return help.patch25FovSelect?.value;
  });
  assert.equal(saved, '2.5');
  console.log('FOV config: visibility, all difficulties/multipliers, combat projection, base preservation and persistence passed.');
} finally {
  await browser?.close();
  await server.close();
}
