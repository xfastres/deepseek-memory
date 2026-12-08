import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

// Refuse to launch a host with a live network interface. Run in a disposable
// network namespace with loopback UP (e.g. a container with --network none).
// The caller must also ensure the namespace has no unrelated local services.
export function assertLoopbackNamespace(netDev = readFileSync('/proc/net/dev', 'utf8')) {
  const names = netDev.split('\n').slice(2).filter(line => line.includes(':'))
    .map(line => line.split(':', 1)[0].trim());
  if (names.length !== 1 || names[0] !== 'lo') {
    throw new Error('Linux probe requires a disposable loopback-only network namespace');
  }
}

export function resolveLinuxHost(packageDirectory, { expectedVersion = '0.2.2-rc.5', nodeVersion = process.versions.node } = {}) {
  const [major, minor, patch] = nodeVersion.split('.').map(Number);
  if (!(major === 24 && (minor > 14 || (minor === 14 && patch >= 1)))) {
    throw new Error('Linux probe requires Node 24.14.1 or later in the Node 24 line');
  }
  if (!isAbsolute(packageDirectory)) throw new Error('provide an absolute installed DSH package directory');
  const root = realpathSync(packageDirectory);
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  if (manifest.name !== '@deepseek-ai/dsh' || manifest.version !== expectedVersion) {
    throw new Error(`expected installed @deepseek-ai/dsh@${expectedVersion}`);
  }
  const bin = manifest.bin?.dsh;
  if (typeof bin !== 'string' || !bin || isAbsolute(bin)) throw new Error('missing relative dsh CLI entry');
  const candidate = resolve(root, bin);
  if (!existsSync(candidate)) throw new Error('DSH CLI entry does not exist; install/build first');
  const entry = realpathSync(candidate);
  const rel = relative(root, entry);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || !statSync(entry).isFile()) {
    throw new Error('DSH CLI entry escapes the package or is not a file');
  }
  return { root, entry, version: manifest.version };
}
