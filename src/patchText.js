import { registerMessages } from './i18n.js';
import messages from './locales/patches.json' with { type: 'json' };

registerMessages(messages);

export { getLanguage, localizeElement, onLanguageChange, t } from './i18n.js';
