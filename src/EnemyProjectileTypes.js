// All weapons can share the current enemy projectile implementation while
// choosing independent recipes. Register a recipe before assigning its ID.
export const DEFAULT_ENEMY_PROJECTILE_TYPE = 'enemy-default';
const types = new Map([[DEFAULT_ENEMY_PROJECTILE_TYPE, Object.freeze({})]]);
// Compatibility ID used by other independently assignable boss loadouts.
types.set('existing', types.get(DEFAULT_ENEMY_PROJECTILE_TYPE));

export function registerEnemyProjectileType(id, definition = {}) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('Projectile type needs a non-empty ID');
  if (id === DEFAULT_ENEMY_PROJECTILE_TYPE || id === 'existing') throw new Error('The stock enemy projectile recipe is reserved');
  for (const key of ['speedMultiplier', 'damageMultiplier', 'scale', 'hitRadius', 'lifetime', 'turnResponse']) {
    if (definition[key] !== undefined && (!Number.isFinite(definition[key]) || definition[key] <= 0)) {
      throw new Error(`Invalid projectile ${key}`);
    }
  }
  if (definition.configureProjectile !== undefined && typeof definition.configureProjectile !== 'function') {
    throw new Error('configureProjectile must be a function');
  }
  if (definition.createMesh !== undefined && typeof definition.createMesh !== 'function') throw new Error('createMesh must be a function');
  if (definition.homing !== undefined && typeof definition.homing !== 'boolean') throw new Error('homing must be a boolean');
  types.set(id, Object.freeze({ ...definition }));
}

export function hasEnemyProjectileType(id) { return types.has(id); }
export function getEnemyProjectileType(id = DEFAULT_ENEMY_PROJECTILE_TYPE) {
  const definition = types.get(id);
  if (!definition) throw new Error(`Unknown enemy projectile type: ${id}`);
  return definition;
}

export function resolveEnemyProjectileAttack(attack) {
  const id = attack.projectileType ?? DEFAULT_ENEMY_PROJECTILE_TYPE;
  const definition = types.get(id);
  if (!definition) throw new Error(`Unknown enemy projectile type: ${id}`);
  return { definition, attack: { ...attack, projectileType: id,
    speed: attack.speed * (definition.speedMultiplier ?? 1),
    damage: attack.damage * (definition.damageMultiplier ?? 1) } };
}

export function configureEnemyProjectile(manager, projectile, attack, definition) {
  projectile.projectileType = attack.projectileType;
  projectile.weaponId = attack.weaponId ?? null;
  projectile.sourceEnemyType = attack.sourceEnemyType ?? null;
  if (definition.scale !== undefined) projectile.mesh.scale.setScalar(definition.scale);
  if (definition.color !== undefined) {
    for (const material of Array.isArray(projectile.mesh.material) ? projectile.mesh.material : [projectile.mesh.material]) {
      material.color?.set(definition.color);
    }
  }
  if (definition.homing === false && projectile.patch11) projectile.patch11.seeking = false;
  definition.configureProjectile?.(projectile, { manager, attack });
  return projectile;
}
