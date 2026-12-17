import './Patch1.js'; // Remove this line to roll back the experimental encounter changes.
import './Patch2.js'; // Remove this line to roll back the boss chase mode.
import './Patch3.js'; // Remove this line to roll back rocket / air-missile weapons.
import './Patch4.js'; // Remove this line to roll back nighttime map lighting.
import './Patch7.js'; // Remove this line to roll back GLB building collapse panels.
import './Patch8.js'; // Remove this line to roll back enemy wreck model replacement.
import './Patch9.js'; // Remove this line to restore gray Patch7 GLB collapse panels.
import './Patch10.js'; // Remove this line to restore the original Patch2 return chase.
import './Patch11.js'; // Remove this line to roll back enemy projectile models, homing and small blasts.
import './Patch12.js'; // Remove this line to roll back configurable enemy attack patterns.
import './Patch13.js'; // Remove this line to roll back single / double / pair boss modes.
import './Patch14.js'; // Remove this line to roll back boss overhead HP bars and restore boss hit flashes.
import './Patch15.js'; // Remove this line to roll back the six optional combat feedback UI features.
import './Patch16.js'; // Remove this line to roll back precomputed building collapse face subdivision.
import './Patch17.js'; // Remove this line to roll back destroyed street prop models.
import './Patch21.js'; // Remove this line to roll back three random low-HP route bosses.
import './Patch22.js'; // Remove this line to roll back high-speed enemy bullets and blue warnings.
import './Patch23.js'; // Remove this line to roll back stage gold, the parts shop and equipment.
import './Patch24.js'; // Remove this line to roll back the single-part in-flight test HUD and hotkeys.
import './Patch25.js'; // Remove this line to restore the original player FOV and remove its config selector.
import './Patch26.js'; // Destructible street objects beside engagement enemy groups.
import './Patch27.js'; // Hide infantry enemy markers while traveling between encounters.
import './Patch28.js'; // Count defeated regular helicopters toward shared ammo resupply.
import './Patch29.js'; // Spawn stationary helicopter waves along each leg of the boss chase.
import './Patch30.js'; // Replace Boss A and regular helicopters with the GLB roster.
// import './Patch31.js'; // Disabled: keep each street object as an individual visible mesh.
import { preloadHelicopterModels } from './Patch30.js';
import { preloadInfantryModels } from './Patch32.js'; // Remove this line to roll back the infantry replacement patch.
import './Patch33.js'; // Remove this line to roll back the load-analysis EASY variants.
import './Patch34.js'; // Reduce infantry waves and delay variant-specific first shots.
import './Patch35.js'; // Replace regular infantry with regular tanks.
import './Patch36.js'; // Spread route tanks across multiple road positions.
import './Patch37.js'; // Reduce each infantry patrol group to 2 and add one heli.
// import { preloadTankModel } from './Patch38.js'; // Temporarily disabled for load testing.
// import './Patch39.js'; // Temporarily disabled for load testing.
import './Patch40.js'; // Keep instanced helicopters eligible for air-missile lock-on.
import { preloadNaxeexTankModel } from './Patch41.js'; // Preload the regular tank roster.
import './Patch42.js'; // Allow route tanks to fire on HARD and HELL.
import './Patch43.js'; // Expire air missiles that lose their target or fly too far.
import { preloadBossBModel } from './Patch44.js'; // Use giant MT-111 for Boss B.
import './Patch45.js'; // Remove this line to roll back continuous helicopter rotor sway.
import './Patch46.js'; // Enemy/weapon attack loadouts and difficulty-specific patterns.
import './Patch47.js'; // Thirty-second recorded replay with external and enemy cameras.
import './Patch48.js'; // Normal/high-speed 1/3/5/10-shot attacks and enemy-specific loadouts.
import './Patch49.js'; // Two-column start screen with always-open parts purchase and equipment.
import './Patch50.js'; // Remove this line to roll back fire-rate/range attack parts.
import './Patch51.js'; // Remove this line to roll back the modular helicopter hangar.
import { Game } from './Game.js';
import { loadStageData } from './stageData.js';
import { beginPhase } from './StartupMetrics.js';
import { installOfflineAssetSupport } from './offlineAssets.js';
import { initializeLanguage, onLanguageChange, registerMessages, t } from './i18n.js';
import staticMessages from './locales/static.json' with { type: 'json' };
// [Attachment point 1]
import { attachSpawnChecker } from './SpawnCheckPlugin.js';

registerMessages(staticMessages);
initializeLanguage();

// Entry point
async function init() {
  installOfflineAssetSupport();
  const routesDone = beginPhase('routeDataLoad');
  await loadStageData();
  // Decode the helicopter roster before Game creates the title screen or an
  // encounter can create a fallback primitive.
  await preloadHelicopterModels();
  // Decode both infantry variants before gameplay so a lethal hit cannot reach
  // Patch8 before the embedded Death animation has been attached.
  await preloadInfantryModels();
  await preloadNaxeexTankModel();
  await preloadBossBModel();
  routesDone();
  const game = new Game();
  // Expose for debugging
  window.game = game;
  // [Attachment point 2]
  attachSpawnChecker(game);
}

init().catch(error => {
  console.error('[Aerial Assault] Unable to start:', error);
  const message = document.createElement('div');
  const updateMessage = () => { message.textContent = t('startup.error', { reason: error.message }); };
  updateMessage();
  onLanguageChange(updateMessage);
  message.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;padding:24px;background:#101820;color:#fff;font:16px sans-serif;text-align:center;z-index:1000';
  document.body.appendChild(message);
});
