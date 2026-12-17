import { registerMessages, t } from './i18n.js';
import catalogMessages from './locales/partsCatalog.json' with { type: 'json' };

registerMessages(catalogMessages);

function partText(part, field) {
  const key = `parts.catalog.${part.id}.${field}`;
  const translation = t(key);
  return translation === key ? part[field] : translation;
}

export const partName = part => partText(part, 'name');
export const partDescription = part => partText(part, 'description');
