// Recipe extensions apply after the common spawn path. Bullet geometry,
// guidance, interception and encounter cleanup remain owned by the manager.
export function customizeEnemyProjectile(manager, projectile, attack, profile) {
  projectile.sourceEnemyType = attack.sourceEnemyType ?? null;
  projectile.damage *= profile.damageMultiplier ?? 1;
  if (profile.scale !== undefined) projectile.mesh.scale.setScalar(profile.scale);
  if (profile.color !== undefined) {
    for (const material of Array.isArray(projectile.mesh.material) ? projectile.mesh.material : [projectile.mesh.material]) {
      material.color?.set(profile.color);
    }
  }
  profile.configureProjectile?.(projectile, { manager, attack });
  return projectile;
}
