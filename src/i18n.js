const DEFAULT_LANGUAGE = 'en';
const FALLBACK_LANGUAGE = 'ja';
const STORAGE_KEY = 'aerial-assault-language';
const languages = new Set([DEFAULT_LANGUAGE, FALLBACK_LANGUAGE]);
const messages = Object.create(null);
const listeners = new Set();
const attributes = {
  'data-i18n-title': 'title',
  'data-i18n-aria-label': 'aria-label',
  'data-i18n-placeholder': 'placeholder',
};
const localizedSelector = ['data-i18n', ...Object.keys(attributes)]
  .map(attribute => `[${attribute}]`).join(', ');

function storedLanguage() {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (languages.has(saved)) return saved;
  } catch { /* Storage may be unavailable. */ }
  return DEFAULT_LANGUAGE;
}

let language = storedLanguage();

export function registerMessages(dictionary) {
  Object.assign(messages, dictionary);
}

export function getLanguage() {
  return language;
}

export function t(key, params = {}) {
  const entry = messages[key];
  const template = entry?.[language] || entry?.[FALLBACK_LANGUAGE] || key;
  return template.replace(/\{(\w+)\}/g, (placeholder, name) =>
    Object.hasOwn(params, name) ? String(params[name]) : placeholder);
}

export function localizeElement(element) {
  const textKey = element.getAttribute('data-i18n');
  if (textKey) element.textContent = t(textKey);
  for (const [source, attribute] of Object.entries(attributes)) {
    const key = element.getAttribute(source);
    if (key) element.setAttribute(attribute, t(key));
  }
}

function localizeDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = language;
  document.querySelectorAll(localizedSelector).forEach(localizeElement);
  const select = document.getElementById('language-select');
  if (select) select.value = language;
}

export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setLanguage(next) {
  if (!languages.has(next) || language === next) return;
  language = next;
  try { globalThis.localStorage?.setItem(STORAGE_KEY, next); }
  catch { /* Keep the in-memory selection. */ }
  localizeDocument();
  for (const listener of listeners) listener(language);
}

export function initializeLanguage() {
  localizeDocument();
  const select = document.getElementById('language-select');
  select?.addEventListener('change', event => {
    setLanguage(event.currentTarget.value);
  });
  // Keep the selector's native behavior without activating aiming or weapons.
  const field = select?.closest('label');
  for (const type of ['mousedown', 'mouseup', 'keydown', 'keyup']) {
    field?.addEventListener(type, event => event.stopPropagation());
  }
}
