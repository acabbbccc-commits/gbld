// Patch51: removable low-poly equipment and an interactive hangar preview.
// Rollback: remove the Patch51 import in main.js, then reload/rebuild.
// No profile migration or changes to the base player model are required.
import * as THREE from 'three';
import { Game } from './Game.js';
import { PARTS_CATALOG } from './Patch23.js';
import { localizeElement, onLanguageChange, registerMessages, t } from './i18n.js';
import { partName } from './partsLocalization.js';
import hangarMessages from './locales/partsHangar.json' with { type: 'json' };

registerMessages(hangarMessages);

// Replace a single factory here to redesign a part without changing its slot,
// saved ID, gameplay effects, or other models. Each factory returns a fresh group.
export const PART_MODEL_FACTORIES = new Map();

function box(group, size, position, color) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size),
    new THREE.MeshPhongMaterial({ color, flatShading: true }));
  mesh.position.set(...position);
  group.add(mesh);
  return mesh;
}

export function createEquipmentModel(part) {
  if (PART_MODEL_FACTORIES.has(part.id)) return PART_MODEL_FACTORIES.get(part.id)(part);
  const group = new THREE.Group();
  const index = PARTS_CATALOG.findIndex(entry => entry.id === part.id);
  const color = new THREE.Color().setHSL((index * 0.083 + 0.08) % 1, 0.55, 0.48);
  if (part.category === 'attack') {
    // One removable assembly: mount, ammunition housing and forward barrels.
    group.position.set(-1.25, -0.15, 0.8);
    box(group, [0.8, 0.2, 0.55], [0, 0, 0], 0x465560);
    box(group, [0.55, 0.65, 1], [-0.25, -0.28, 0.2], color);
    for (const x of [-0.4, -0.1]) {
      box(group, [0.14, 0.14, 1.4 + index % 3 * 0.25], [x, -0.28, 1.05], 0x28343c);
    }
  } else {
    // One removable assembly: rear equipment box, beacon and antenna.
    group.position.set(0, 0.2, -2.3);
    box(group, [1.15, 0.65, 0.8], [0, 0, 0], color);
    box(group, [0.28, 0.24, 0.28], [0, 0.45, 0], 0x8fe7ff);
    box(group, [0.06, 0.7 + index % 3 * 0.1, 0.06], [0.4, 0.6, 0], 0xc6d8df);
  }
  return group;
}

function release(root) {
  root.traverse(object => {
    object.geometry?.dispose();
    if (Array.isArray(object.material)) object.material.forEach(material => material.dispose());
    else object.material?.dispose();
  });
}

export function setHelicopterEquipment(heli, ids) {
  let mount = heli.getObjectByName('patch51-equipment');
  if (!mount) {
    mount = new THREE.Group();
    mount.name = 'patch51-equipment';
    heli.add(mount);
  }
  const signature = ids.join('|');
  if (mount.userData.signature === signature) return;
  for (const child of [...mount.children]) { mount.remove(child); release(child); }
  for (const id of ids) {
    const part = PARTS_CATALOG.find(entry => entry.id === id);
    if (!part) continue;
    const model = createEquipmentModel(part);
    model.name = `part:${id}`;
    model.userData.partId = id;
    model.userData.category = part.category;
    mount.add(model);
  }
  mount.userData.signature = signature;
}

function installHangar(game) {
  const screen = game.ui?.startScreen;
  const shop = screen?.querySelector('.patch23-shop');
  if (!shop || screen.querySelector('.patch51-hangar')) return;
  const panel = document.createElement('section');
  panel.className = 'patch51-hangar';
  panel.style.cssText = 'margin:16px 0;padding:12px;border:1px solid #547b91;border-radius:10px;background:#08131f;min-width:0';
  panel.innerHTML = `
    <strong data-i18n="parts.hangar.title"></strong>
    <div class="patch51-viewport" style="height:260px;width:100%;touch-action:none;cursor:grab"
      role="img" data-i18n-aria-label="parts.hangar.previewLabel"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" data-hangar="rotate" data-i18n="parts.hangar.pauseRotation"></button>
      <button type="button" data-hangar="reset" data-i18n="parts.hangar.resetView"></button>
    </div>
    <p style="font-size:12px" data-i18n="parts.hangar.help"></p>
    <div class="patch51-status" role="status" style="font-size:12px"></div>`;
  panel.querySelectorAll('[data-i18n], [data-i18n-aria-label]').forEach(localizeElement);
  shop.parentNode.insertBefore(panel, shop);
  // Keep the preview with the shop in Patch49's right column.
  const column = document.createElement('div');
  column.style.minWidth = '0';
  panel.before(column);
  column.append(panel, shop);
  for (const button of panel.querySelectorAll('button')) {
    button.style.cssText = 'padding:8px 10px;border:1px solid #547b91;border-radius:5px;background:#193449;color:#eaf5ff;cursor:pointer';
  }
  for (const event of ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup']) {
    panel.addEventListener(event, event => event.stopPropagation());
  }
  const viewport = panel.querySelector('.patch51-viewport');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); }
  catch {
    viewport.dataset.i18n = 'parts.hangar.unavailable';
    localizeElement(viewport);
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  viewport.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xc7eaff, 0x28302b, 2));
  const light = new THREE.DirectionalLight(0xffffff, 2.5);
  light.position.set(3, 6, 5); scene.add(light);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
  camera.position.set(4, 2.5, 5); camera.lookAt(0, 0, -0.3);
  const pivot = new THREE.Group(); scene.add(pivot);
  // Clone the actual player's aircraft; shared base geometry is never disposed.
  const heli = game.player.mesh.clone(true);
  heli.position.set(0, 0, 0); heli.rotation.set(0, 0, 0); heli.visible = true;
  const oldMount = heli.getObjectByName('patch51-equipment');
  oldMount?.removeFromParent();
  pivot.add(heli);
  let auto = true, dragging = false, x = 0, y = 0;
  const rotate = panel.querySelector('[data-hangar="rotate"]');
  rotate.onclick = () => {
    auto = !auto;
    rotate.dataset.i18n = auto ? 'parts.hangar.pauseRotation' : 'parts.hangar.resumeRotation';
    localizeElement(rotate);
  };
  panel.querySelector('[data-hangar="reset"]').onclick = () => pivot.rotation.set(0, 0, 0);
  viewport.onpointerdown = event => {
    if (!event.isPrimary) return;
    dragging = true; x = event.clientX; y = event.clientY;
    viewport.setPointerCapture(event.pointerId);
  };
  viewport.onpointermove = event => {
    if (!dragging) return;
    pivot.rotation.y += (event.clientX - x) * 0.01;
    pivot.rotation.x = THREE.MathUtils.clamp(pivot.rotation.x + (event.clientY - y) * 0.01, -0.8, 0.8);
    x = event.clientX; y = event.clientY;
  };
  viewport.onpointerup = viewport.onpointercancel = viewport.onlostpointercapture = () => { dragging = false; };
  const sync = () => {
    const ids = [...shop.querySelectorAll('.patch23-slots [data-parts-action="unequip"]')].map(button => button.dataset.partId);
    setHelicopterEquipment(heli, ids);
    setHelicopterEquipment(game.player.mesh, ids);
    panel.querySelector('.patch51-status').textContent = ids.length
      ? ids.map(id => partName(PARTS_CATALOG.find(part => part.id === id) || { id, name: id })).join(' / ')
      : t('parts.hangar.empty');
  };
  new MutationObserver(sync).observe(shop, { childList: true, subtree: true });
  onLanguageChange(sync);
  sync();
  let last = 0;
  renderer.setAnimationLoop(time => {
    const dt = Math.min((time - last) / 1000, 0.05); last = time;
    if (game.state !== 'start' || document.hidden || !panel.getClientRects().length) return;
    const width = Math.max(1, viewport.clientWidth), height = viewport.clientHeight;
    if (renderer.domElement.width !== Math.floor(width * renderer.getPixelRatio()) || renderer.domElement.height !== Math.floor(height * renderer.getPixelRatio())) {
      renderer.setSize(width, height, false);
      renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
      camera.aspect = width / height; camera.updateProjectionMatrix();
    }
    if (auto && !dragging) pivot.rotation.y += dt * 0.35;
    renderer.render(scene, camera);
  });
  game.hangarPreview = { heli, pivot, renderer, panel };
}

const waitForStage = Game.prototype._waitForStage;
Game.prototype._waitForStage = function (...args) {
  const result = waitForStage.apply(this, args);
  installHangar(this);
  return result;
};
