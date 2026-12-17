// Keep optional catalog data independent of the removable shop patch.
const entries = [];
const listeners = [];

export function registerParts(parts) {
  for (const listener of listeners) listener(parts);
  entries.push(...parts);
}

export function onPartsRegistered(listener) {
  listener(entries);
  listeners.push(listener);
}
