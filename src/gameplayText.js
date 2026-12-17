import gameplayMessages from './locales/gameplay.json' with { type: 'json' };
import { formatGameMode } from './gameModes.js';
import { registerMessages, t } from './i18n.js';

registerMessages(gameplayMessages);

export function localizedGameMode(mode, fallbackMode = 'easy') {
  const selectedMode = mode || fallbackMode;
  const key = `gameplay.mode.${selectedMode}`;
  const label = t(key);
  return label === key ? formatGameMode(selectedMode) : label;
}

export function stageName(stageId, sourceName) {
  const key = `gameplay.stage.${stageId}`;
  const label = t(key);
  return label === key ? sourceName || t('gameplay.stage.neon-city') : label;
}

export function stageDescription(stageId, sourceDescription) {
  const key = `gameplay.stageDescription.${stageId}`;
  const description = t(key);
  return description === key ? sourceDescription : description;
}

export function routeName(sourceName, routeId) {
  const key = `gameplay.route.named.${routeId}`;
  const label = t(key);
  if (label !== key) return label;
  if (!sourceName) return t('gameplay.route.central-run');

  const generated = /^(Auto Route|Route) (\d+)(?:\uFF08(\d{14})\uFF09)?(\(GPU generation\))?(?: \[([^\]]+)\])?$/.exec(sourceName);
  if (!generated) return sourceName;

  const [, kind, number, compactTimestamp, gpu, timestamp] = generated;
  let route = t(kind === 'Auto Route' ? 'gameplay.route.auto' : 'gameplay.route.numbered', { number });
  if (compactTimestamp) route = t('gameplay.route.compactTimestamp', { route, timestamp: compactTimestamp });
  if (gpu) route = t('gameplay.route.gpu', { route });
  if (timestamp) route = t('gameplay.route.timestamp', { route, timestamp });
  return route;
}
