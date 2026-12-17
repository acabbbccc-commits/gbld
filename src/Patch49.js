// Patch49: two-column sortie preparation with the existing stage parts shop.
// Rollback: remove this import from main.js, then reload/rebuild.
import { Game } from './Game.js';
import { localizeElement } from './i18n.js';

function installStartLayout(game) {
  const screen = game.ui?.startScreen;
  if (!screen || screen.querySelector('.patch49-layout')) return;
  const shop = screen.querySelector('.patch23-shop');
  if (!shop) return; // Leave the original title intact when Patch23 is disabled.

  if (!document.getElementById('patch49-style')) {
    const style = document.createElement('style');
    style.id = 'patch49-style';
    style.textContent = `
      #start-screen:has(.patch49-layout) {
        box-sizing: border-box; justify-content: flex-start; align-items: center;
        padding: 28px; background: linear-gradient(135deg, #06111bef, #101722f5);
        color: #eaf5ff; pointer-events: auto;
      }
      #start-screen .patch49-layout {
        display: grid; grid-template-columns: minmax(0, .95fr) minmax(0, 1.05fr);
        gap: 24px; width: 100%; max-width: 1380px; margin: auto;
        min-height: 0; align-items: start;
      }
      #start-screen .patch49-mission, #start-screen .patch23-shop {
        box-sizing: border-box; min-width: 0; width: 100%; margin: 0;
        border: 1px solid #355063; border-radius: 14px; padding: 24px;
        background: #0c1b2bea; box-shadow: 0 12px 36px #0004;
      }
      #start-screen .patch49-mission { display: flex; flex-direction: column; align-items: stretch; }
      #start-screen h1 { font-size: clamp(26px, 3.1vw, 44px); margin: 0 0 18px; letter-spacing: 1px; }
      #start-screen .patch49-mission > p { font-size: 15px; margin: 10px 0; line-height: 1.5; }
      #start-screen #stage-route-options {
        grid-template-columns: repeat(2, minmax(0, 1fr)); width: 100%; margin: 6px 0;
      }
      #start-screen .selection-field, #start-screen .selection-field select { min-width: 0; box-sizing: border-box; }
      #start-screen #stage-description { text-align: left; font-size: 12px; overflow-wrap: anywhere; }
      #start-screen #difficulty-options {
        display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 12px 0 18px;
      }
      #start-screen .difficulty-button { min-width: 0; padding: 12px 8px; font-size: 15px; }
      #start-screen [data-patch13-battles] { width: 100%; min-width: 0; margin: 0 0 18px; }
      #start-screen [data-patch13-battles] section {
        display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;
      }
      #start-screen .patch13-heading { grid-column: 1 / -1; text-align: left; margin: 4px 0; }
      #start-screen [data-patch13-battles] button { padding: 10px 6px; font-size: 12px; overflow-wrap: anywhere; }
      #start-screen .config-button { min-width: 0; width: 100%; }
      #start-screen .controls-hint { order: 1; font-size: 12px; }
      #start-screen .patch23-shop { border-color: #547b91; font-size: 14px; }
      #start-screen .patch23-shop summary {
        list-style: none; cursor: default; font-size: 17px; line-height: 1.65;
        padding-bottom: 14px; border-bottom: 1px solid #355063; overflow-wrap: anywhere;
      }
      #start-screen .patch23-shop summary::-webkit-details-marker { display: none; }
      #start-screen .patch23-slots { gap: 8px; margin: 14px 0; }
      #start-screen .patch23-slots > * { padding: 8px 10px; border: 1px solid #547b91; border-radius: 5px; }
      #start-screen .patch23-card { gap: 16px; padding: 13px 0; }
      #start-screen .patch23-card > div { min-width: 0; overflow-wrap: anywhere; }
      #start-screen .patch23-card > button { flex-shrink: 0; min-width: 82px; }
      @media (max-width: 900px) {
        #start-screen:has(.patch49-layout) { padding: 16px; }
        #start-screen .patch49-layout { grid-template-columns: minmax(0, 1fr); max-width: 680px; gap: 16px; }
      }
      @media (max-width: 420px) {
        #start-screen .patch49-mission, #start-screen .patch23-shop { padding: 16px; }
        #start-screen #stage-route-options { grid-template-columns: minmax(0, 1fr); }
        #start-screen .patch23-card { gap: 8px; }
      }
    `;
    document.head.appendChild(style);
  }

  const layout = document.createElement('div');
  layout.className = 'patch49-layout';
  const mission = document.createElement('section');
  mission.className = 'patch49-mission';
  mission.dataset.i18nAriaLabel = 'static.mission';
  localizeElement(mission);
  // Move the original elements so their listeners, values and UI references survive.
  for (const child of [...screen.children]) {
    if (child !== shop) mission.appendChild(child);
  }
  shop.open = true;
  const summary = shop.querySelector('summary');
  summary?.addEventListener('click', event => event.preventDefault());
  // Also keep the panel open if a host changes the details state directly.
  shop.addEventListener('toggle', () => { if (!shop.open) shop.open = true; });
  layout.append(mission, shop);
  screen.appendChild(layout);
}

const waitForStage = Game.prototype._waitForStage;
Game.prototype._waitForStage = function (...args) {
  const result = waitForStage.apply(this, args);
  installStartLayout(this);
  return result;
};
