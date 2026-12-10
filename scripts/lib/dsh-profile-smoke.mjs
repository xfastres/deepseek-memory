import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const memoryBundle = '@local/dsh-memory';

export function buildLinkedWebProfile(original, sourceDirectory) {
  const bundles = original?.dsh?.profile?.bundles;
  if (!Array.isArray(bundles) || bundles[0] !== '@deepseek-ai/dsh-base' ||
      !bundles.includes('@deepseek-ai/dsh-web-app')) throw new Error('expected the shipped DSH Web profile');
  if (bundles.includes(memoryBundle) || Object.hasOwn(original.dependencies ?? {}, memoryBundle)) {
    throw new Error('AI Brain is already configured in this profile');
  }
  if (!isAbsolute(sourceDirectory)) throw new Error('source link must use an absolute path');
  return {
    ...original,
    dependencies: { ...original.dependencies, [memoryBundle]: 'link:' + sourceDirectory },
    dsh: { ...original.dsh, profile: { ...original.dsh.profile, bundles: [...bundles, memoryBundle] } },
  };
}

// rc.5 app announces its authenticated root only after the Loader settles.
// Accept a literal IPv4 loopback origin; do not echo a URL even on errors.
export function parseWebReadyLine(line) {
  const match = /^dsh web: (https?:\S+)$/u.exec(line);
  if (!match) return null;
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/\?token=[A-Za-z0-9_-]+$/u.test(match[1]) ||
      !URL.canParse(match[1])) throw new Error('expected a loopback-only DSH readiness URL');
  return new URL(match[1]);
}

export function smokeEnvironment(root, gitExecutable) {
  const home = join(root, 'home');
  return {
    PATH: [dirname(process.execPath), dirname(gitExecutable)].join(delimiter),
    HOME: home,
    DSH_HOME: join(home, '.dsh'),
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_CACHE_HOME: join(root, 'cache'),
    XDG_RUNTIME_DIR: join(root, 'run'),
    TMPDIR: join(root, 'tmp'),
    DSH_TELEMETRY_DISABLED: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
    CI: 'true',
    NO_COLOR: '1',
  };
}

// Keep the dependency in the manifest until pnpm remove can update the lock.
export function withoutMemoryBundle(profile) {
  const bundles = profile.dsh.profile.bundles.filter(bundle => bundle !== memoryBundle);
  return { ...profile, dsh: { ...profile.dsh, profile: { ...profile.dsh.profile, bundles } } };
}

// pnpm removes the dependencies field when the last dependency is removed.
// Only that missing-vs-empty representation is equivalent; compare every
// other key (including unknown profile metadata) with strict equality.
export function profileRollbackChanges(original, candidate) {
  const emptyDependencies = manifest => !Object.hasOwn(manifest, 'dependencies') ||
    isDeepStrictEqual(manifest.dependencies, {});
  return [...new Set([...Object.keys(original), ...Object.keys(candidate)])].sort().filter(key => {
    if (key === 'dependencies' && emptyDependencies(original) && emptyDependencies(candidate)) return false;
    return Object.hasOwn(original, key) !== Object.hasOwn(candidate, key) ||
      !isDeepStrictEqual(original[key], candidate[key]);
  });
}
