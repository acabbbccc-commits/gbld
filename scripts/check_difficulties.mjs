// Verify the built title, remaining modes, saved settings and boss shortcuts.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { CONFIG } from '../src/config.js';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const difficulties = ['tutorial', 'easy', 'hard', 'hell'];
const removedDifficulty = 'semi' + 'easy';
const unlockKey = 'aerial-assault-unlocked-difficulties';
for (const settings of [CONFIG.player.startingLives, CONFIG.missile.initialAmmo,
  CONFIG.missile.objectRewardEvery, CONFIG.killStreak.windowSeconds, CONFIG.killStreak.lifeRewards]) {
  assert.deepEqual(Object.keys(settings), difficulties);
}
assert.ok(!(await readFile(path.join(dist, 'assets/aerial-assault.js'), 'utf8')).includes(removedDifficulty));
const fixture = JSON.parse(await readFile(path.join(root, 'shibuya_panels.json'), 'utf8'));
fixture.buildings = fixture.buildings.slice(0, 1);
fixture.appearance.images = fixture.appearance.images.map(() =>
  'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="100%" height="100%" fill="gray"/></svg>').toString('base64'));
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const filename = path.resolve(dist, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(dist, filename);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', path.extname(filename) === '.js' ? 'text/javascript' :
      path.extname(filename) === '.html' ? 'text/html' :
        path.extname(filename) === '.json' ? 'application/json' : 'application/octet-stream');
    response.end(await readFile(filename));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluateOnNewDocument(() => { window.requestAnimationFrame = () => 0; });
  await page.setRequestInterception(true);
  page.on('request', request => request.url().endsWith('/shibuya_panels.json')
    ? request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture) })
    : request.continue());
  const ready = () => page.waitForFunction(() => window.game && !document.querySelector('[data-difficulty="easy"]').disabled,
    { timeout: 180000, polling: 100 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'domcontentloaded' });
  await ready();
  assert.deepEqual(await page.evaluate(() => window.game.unlockedDifficulties), ['easy']);
  assert.deepEqual(await page.$$eval('[data-difficulty]', buttons => buttons.filter(button => !button.hidden).map(button => button.dataset.difficulty)), ['tutorial', 'easy']);
  assert.deepEqual(await page.$$eval('[data-difficulty]', buttons => buttons.map(button => button.dataset.difficulty)), difficulties);
  for (const selector of ['[data-start-boss]', '[data-start-last-boss]', '[data-open-config]']) {
    assert.ok(await page.$(selector), `Missing retained button: ${selector}`);
  }
  await page.click('[data-open-config]');
  assert.equal(await page.$eval('#config-screen', panel => getComputedStyle(panel).display !== 'none'), true);
  assert.deepEqual(await page.evaluate(() => [...window.game.help.settingsDifficultySelect.options].map(option => option.value)), difficulties);
  await page.click('[data-close-config]');
  await page.evaluate(() => {
    const game = window.game;
    game.difficulty = 'tutorial';
    game._recordDifficultyClear();
  });
  assert.deepEqual(await page.evaluate(() => window.game.unlockedDifficulties), ['easy']);
  for (const [cleared, expected] of [['easy', ['easy', 'hard']], ['hard', ['easy', 'hard', 'hell']]]) {
    await page.evaluate(difficulty => { window.game.difficulty = difficulty; window.game._recordDifficultyClear(); }, cleared);
    assert.deepEqual(await page.evaluate(() => window.game.unlockedDifficulties), expected);
    assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), unlockKey), expected);
  }
  // Existing progress/settings must retain the remaining difficulty entries.
  await page.evaluate(({ unlockKey, removedDifficulty }) => {
    localStorage.setItem(unlockKey, JSON.stringify(['easy', removedDifficulty, 'hard', 'hell']));
    localStorage.setItem('aerial-assault-help-settings', JSON.stringify({ easy: { enemyMarkerTank: false }, [removedDifficulty]: {} }));
    localStorage.setItem('aerial-assault-patch15-ui-settings', JSON.stringify({ easy: { scoreReels: false }, [removedDifficulty]: {} }));
    localStorage.setItem('aerial-assault-patch16-collapse-settings', JSON.stringify({ easy: { enabled: false, pieces: 6 }, [removedDifficulty]: {} }));
  }, { unlockKey, removedDifficulty });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
  assert.deepEqual(await page.evaluate(() => window.game.unlockedDifficulties), ['easy', 'hard', 'hell']);
  assert.deepEqual(await page.evaluate(() => Object.keys(window.game.help.settingsByDifficulty)), difficulties);
  assert.deepEqual(await page.evaluate(() => {
    const settings = window.game.help.settingsByDifficulty.easy;
    window.game.help._saveSettings();
    return [settings.enemyMarkerTank, settings.scoreReels, settings.buildingCollapseSubdivision, settings.buildingCollapseFace6];
  }), [false, false, false, true]);
  for (const key of ['aerial-assault-help-settings', 'aerial-assault-patch15-ui-settings', 'aerial-assault-patch16-collapse-settings']) {
    assert.deepEqual(await page.evaluate(key => Object.keys(JSON.parse(localStorage.getItem(key))), key), difficulties);
  }
  const reports = [];
  const randomBossCompositions = [
    ['bossF', 'bossF'], ['bossA', 'bossF'], ['bossE', 'bossE'], ['bossA', 'bossE'],
    ['bossA', 'bossA'], ['bossB', 'bossB'], ['bossC', 'bossC'],
    ['bossA', 'bossB'], ['bossA', 'bossC'], ['bossD', 'bossD'], ['bossA', 'bossD'],
  ];
  for (const difficulty of ['easy', 'hard']) {
    for (const [index, expected] of randomBossCompositions.entries()) {
      const actual = await page.evaluate(({ difficulty, index, count }) => {
        const random = Math.random;
        // Only fix the selection draw; enemy/model randomness remains normal.
        Math.random = () => { Math.random = random; return (index + 0.5) / count; };
        try {
          window.game._startGame(difficulty, { startAtBoss: 'final' });
          window.game.player.railProgress = 1;
          window.game.enemyManager.checkSpawns(1, window.game.stage, window.game.player.mesh.position);
          return window.game.enemyManager.enemies.filter(enemy => enemy.alive && enemy.type.startsWith('boss')).map(enemy => enemy.type);
        } finally { Math.random = random; }
      }, { difficulty, index, count: randomBossCompositions.length });
      assert.deepEqual(actual, expected, `${difficulty}: random boss choice ${index}`);
      await page.evaluate(() => window.game._restartGame());
      await ready();
    }
  }
  for (const mapType of ['json', 'glb']) {
    await page.select('#map-type-select', mapType);
    await ready();
    for (const difficulty of difficulties) {
      await page.click(`[data-difficulty="${difficulty}"]`);
      const state = await page.evaluate(() => ({ mode: window.game.difficulty, state: window.game.state,
        lives: window.game.player.lives, ammo: window.game.missileAmmo, reward: window.game.nextKillStreakLifeReward }));
      assert.deepEqual(state, { mode: difficulty, state: 'playing', lives: CONFIG.player.startingLives[difficulty],
        ammo: CONFIG.missile.initialAmmo[difficulty], reward: CONFIG.killStreak.lifeRewards[difficulty].firstAt });
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => window.game.state), 'paused');
      await page.click('[data-pause-exit]');
      await ready();
      reports.push({ mapType, ...state });
    }
    await page.evaluate(difficulty => window.game._startGame(difficulty), removedDifficulty);
    assert.equal(await page.evaluate(() => window.game.difficulty), 'easy');
    await page.evaluate(() => window.game._restartGame());
    await ready();
    await page.click('[data-start-boss]');
    assert.equal(await page.evaluate(() => window.game.state), 'playing');
    assert.ok(await page.evaluate(() => window.game.player.railProgress < 1), 'BOSS must retain the intermediate shortcut');
    await page.evaluate(() => window.game._restartGame());
    await ready();
    // Supply a shortcut encounter to exercise BOSS independently of difficulty.
    const midProgress = await page.evaluate(() => {
      const game = window.game;
      game.stageConfig.engagements.push({ t: 0.7, type: 'mixed', mode: 'boss', composition: ['bossA'],
        count: 1, spread: 24, bossShortcut: 'mid', difficulties: [] });
      game._restartGame();
      return 0.7;
    });
    await ready();
    await page.click('[data-start-boss]');
    assert.equal(await page.evaluate(() => window.game.player.railProgress), midProgress);
    assert.ok(await page.evaluate(() => Boolean(window.game.enemyManager.bossController.getEnemy())));
    await page.evaluate(() => {
      window.game.stageConfig.engagements.pop();
      window.game._restartGame();
    });
    await ready();
    await page.click('[data-start-last-boss]');
    assert.deepEqual(await page.evaluate(() => [window.game.difficulty, window.game.state, window.game.player.railProgress]), ['easy', 'playing', 1]);
    await page.evaluate(() => window.game._restartGame());
    await ready();
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ checks: 'remaining modes, unlock order, legacy saves, CONFIG, boss shortcuts and pause/return', reports }, null, 2));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
