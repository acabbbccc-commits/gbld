import { Game } from './Game.js';
import { Help } from './Help.js';
import { localizeElement, onLanguageChange, t } from './patchText.js';

// Rollback: remove the Patch25 import from main.js and reload/rebuild.
// Keep base camera.fov intact for encounter framing and departure interpolation.
// The expanded projection matrix is shared by rendering and aiming raycasters.
export const FOV_MULTIPLIERS = [1, 1.2, 1.5, 2, 2.5];
const KEY = 'aerial-assault-patch25-fov';
const DIFFICULTIES = ['tutorial', 'easy', 'hard', 'hell'];
let stored;
try { stored = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* Defaults. */ }
const settings = Object.fromEntries(DIFFICULTIES.map(difficulty => [difficulty,
  FOV_MULTIPLIERS.includes(stored?.[difficulty]) ? stored[difficulty] : 1.5]));

export function expandedFov(base, multiplier) {
  return Math.min(170, base * multiplier);
}

const createPanel = Help.prototype._createSettingsPanel;
Help.prototype._createSettingsPanel = function (...args) {
  const result = createPanel.apply(this, args);
  const label = document.createElement('label');
  label.className = 'help-settings__difficulty';
  const caption = document.createElement('span');
  caption.dataset.i18n = 'patch.fov.label';
  localizeElement(caption);
  const select = document.createElement('select');
  select.dataset.patch25Fov = '';
  select.dataset.i18nAriaLabel = 'patch.fov.multiplier';
  localizeElement(select);
  for (const multiplier of FOV_MULTIPLIERS) {
    const option = document.createElement('option');
    option.value = String(multiplier);
    option.textContent = `${multiplier}x`;
    if (multiplier === 1.5) {
      const updateDefault = () => { option.textContent = t('patch.fov.default', { multiplier }); };
      updateDefault();
      onLanguageChange(updateDefault);
    }
    select.appendChild(option);
  }
  select.value = String(settings[this.settingsDifficulty]);
  select.addEventListener('change', () => {
    const value = Number(select.value);
    if (!FOV_MULTIPLIERS.includes(value)) return;
    settings[this.settingsDifficulty] = value;
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* Session setting. */ }
  });
  this.patch25FovSelect = select;
  label.append(caption, select);
  this.settingsPanel.appendChild(label);
  return result;
};

const setDifficulty = Help.prototype.setSettingsDifficulty;
Help.prototype.setSettingsDifficulty = function (...args) {
  const result = setDifficulty.apply(this, args);
  if (this.patch25FovSelect) this.patch25FovSelect.value = String(settings[this.settingsDifficulty]);
  return result;
};

const attached = new WeakSet();
const animate = Game.prototype._animate;
Game.prototype._animate = function (...args) {
  const camera = this.camera;
  if (!attached.has(camera)) {
    attached.add(camera);
    const updateProjection = camera.updateProjectionMatrix;
    camera.updateProjectionMatrix = () => {
      const base = camera.fov;
      camera.patch25EffectiveFov = expandedFov(base, settings[this.difficulty] ?? 1.5);
      try {
        camera.fov = camera.patch25EffectiveFov;
        return updateProjection.call(camera);
      } finally {
        camera.fov = base;
      }
    };
  }
  // Refresh before gameplay/markers also when difficulty or config changes.
  camera.updateProjectionMatrix();
  return animate.apply(this, args);
};
