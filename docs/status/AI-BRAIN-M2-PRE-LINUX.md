# Linux-first M2-Pre follow-up — 2026-12-08

Owner changed the execution order: Linux is the primary engineering and test environment; Windows/Electron-specific acceptance remains separate. This does not grant M2 production integration, real providers, or private-data use.

Upstream sources: [official DSH README](https://github.com/deepseek-ai/deepseek-harness), [CLI README](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/README.md), [CLI package manifest](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/package.json). They document the official npm CLI and Web/headless profiles. The current upstream master is not proof that the exact RC.5 npm artifact is published or equivalent to the Windows installer.

## Actual execution in this container

Linux x86-64, Node 22.16.0, Git 2.47.3. Direct GitHub checkout failed with DNS resolution error; npm view @deepseek-ai/dsh@0.2.2-rc.5 failed EAI_AGAIN for registry.npmjs.org. No DSH binary or target Node 24 installed. The current session cannot access Moss's separate machine. No real DSH run or new S0 regression is claimed.

Added Linux launcher preflight and adapted the existing probe entry to accept the explicit installed package root and git binary. Pinned manifest name/version, Node 24.14.1+, rejects relative/escaping CLI entries, requires an isolated loopback-only Linux network namespace. Existing synthetic receiver and child process restrictions remain; no external model calls.

- `node --test linux-host-launch.test.mjs` in a temporary directory: 2/2 on Node 22.16.0, using synthetic manifests and injected version strings. Tested Git blobs: helper ef1061663b07d2d8c63ce7db2434134e7ebd0b62, test 9d2a16e594eb571208b15b35d6cd6b547792957d.
- Actual container network namespace refused (non-loopback interface).
- `unshare --user --map-root-user --net` created a real separate namespace, preflight accepted only lo; after `ip link set lo up`, actual Node HTTP server/fetch returned ok on loopback. This validates isolation/bootstrap primitives, not DSH or model egress. Full adapted host script has not executed on RC.5.

## Reproduce in a disposable Linux test machine

Use a fresh non-production checkout, no credential files or private data accessible to the test OS account. Obtain official package only, inspect published metadata and integrity, use the exact version if available. Do not silently substitute another version. Install outside the isolated namespace; then execute within a disposable loopback-only namespace (no other local services).

```sh
npm view @deepseek-ai/dsh@0.2.2-rc.5 version engines dist.integrity
# Only if exact published version exists, use a clean temporary prefix.
npm install --prefix /absolute/test-prefix --save-exact @deepseek-ai/dsh@0.2.2-rc.5
node --test scripts/lib/linux-host-launch.test.mjs
unshare --user --map-root-user --net sh -c 'ip link set lo up && node scripts/ai-brain-m2-pre.mjs /absolute/test-prefix/node_modules/@deepseek-ai/dsh /usr/bin/git'
```

The namespace interface check is not a general filesystem sandbox, and package installation must not be performed in a credential-bearing environment. If RC.5 is unavailable, report exact error; obtain trusted equivalent source/tag, record version divergence and repeat target-platform checks. Check serialized requests and zero-delivery negative cases before marking a P0 closed. Existing observer does not prove all egress or final HEAD visibility. Keep actual interactive provenance, orphan Git children, prompt revocation and Windows-specific regression open until independently verified. No S0-5 or main merge.
