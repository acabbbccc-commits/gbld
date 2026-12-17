import './gameplayText.js';
import { onLanguageChange, t } from './i18n.js';

const STAFF_ROLES = [
  'director', 'gameDesigner', 'producer', 'projectManager', 'leadDeveloper',
  'leadProgrammer', 'gameplayProgrammer', 'uiProgrammer', 'artDirector',
  'modeler', 'vfxArtist', 'uiUxDesigner', 'composer', 'soundDesigner', 'tester',
];

const BASE_SPEED = 34;
const HOLD_SPEED = 150;

export class Ending {
  constructor() {
    this.element = document.createElement('section');
    this.element.id = 'ending-screen';
    this.element.style.cssText = `position:fixed;inset:0;z-index:30;display:none;overflow:hidden;background:#000;color:#fff;font-family:'Courier New',monospace;text-align:center;cursor:pointer;user-select:none;`;
    this.roll = document.createElement('div');
    this.roll.style.cssText = `position:absolute;top:0;left:0;width:100%;padding:100vh 24px 48px;font-size:clamp(20px,3vw,30px);line-height:1.5;font-weight:bold;text-shadow:0 0 12px currentColor;white-space:pre-line;`;
    this.element.appendChild(this.roll);
    this.hint = document.createElement('div');
    this.hint.style.cssText = `position:absolute;bottom:24px;left:0;width:100%;font-size:14px;color:rgba(255,255,255,.65);pointer-events:none;`;
    this.element.appendChild(this.hint);
    document.body.appendChild(this.element);

    this.isHolding = false;
    this.isComplete = false;
    this.didFinish = false;
    this.position = 0;
    this.lastTime = 0;
    this.onComplete = null;
    this._localize();
    onLanguageChange(() => this._localize());
    this._frame = this._frame.bind(this);
    this.element.addEventListener('pointerdown', event => {
      event.preventDefault();
      if (this.isComplete) {
        this._finish();
        return;
      }
      this.isHolding = true;
      this.element.setPointerCapture?.(event.pointerId);
    });
    const stopHolding = () => { this.isHolding = false; };
    this.element.addEventListener('pointerup', stopHolding);
    this.element.addEventListener('pointercancel', stopHolding);
    this.element.addEventListener('lostpointercapture', stopHolding);
    this.element.addEventListener('contextmenu', event => event.preventDefault());
    window.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || this.element.style.display === 'none') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this._finish();
    }, true);
  }

  _localize() {
    this.element.setAttribute('aria-label', t('gameplay.ending.credits'));
    const name = t('gameplay.ending.staffName');
    this.roll.textContent = STAFF_ROLES.map(role => t('gameplay.ending.staffLine', {
      role: t(`gameplay.ending.staff.${role}`),
      name,
    })).join('\n') + `\n\n${t('gameplay.ending.thanks')}`;
    this._localizeHint();
  }

  _localizeHint() {
    this.hint.textContent = t(this.isComplete ? 'gameplay.ending.return' : 'gameplay.ending.controls');
  }

  start(difficulty, onComplete) {
    this.position = 0;
    this.lastTime = 0;
    this.isHolding = false;
    this.isComplete = false;
    this.didFinish = false;
    this.onComplete = onComplete;
    this.roll.style.transform = 'translateY(0)';
    this.roll.style.color = difficulty === 'hell' ? '#ffd76a' : '#fff';
    this._localizeHint();
    this.hint.style.display = 'block';
    this.element.style.display = 'block';
    document.body.style.cursor = 'pointer';
    this.frameId = requestAnimationFrame(this._frame);
  }

  hide() {
    this.isHolding = false;
    this.element.style.display = 'none';
  }

  _finish() {
    if (this.didFinish) return;
    this.didFinish = true;
    this.isHolding = false;
    this.onComplete?.();
  }

  _frame(timestamp) {
    if (this.element.style.display === 'none') return;
    const dt = this.lastTime ? Math.min((timestamp - this.lastTime) / 1000, 0.05) : 0;
    this.lastTime = timestamp;
    if (!this.isComplete) {
      this.position += dt * (BASE_SPEED + (this.isHolding ? HOLD_SPEED : 0));
      this.roll.style.transform = `translateY(${-this.position}px)`;
      const endPosition = this.roll.offsetHeight + window.innerHeight;
      if (this.position >= endPosition) {
        this.isComplete = true;
        this._localizeHint();
        this.roll.style.transform = `translateY(${-endPosition}px)`;
      }
    }
    this.frameId = requestAnimationFrame(this._frame);
  }
}
