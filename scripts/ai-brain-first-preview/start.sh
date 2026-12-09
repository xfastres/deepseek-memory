#!/bin/sh
set -eu
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if ! command -v node >/dev/null 2>&1 || ! node -e "const a=process.versions.node.split('.').map(Number);process.exit(a[0]>24||a[0]===24&&(a[1]>14||a[1]===14&&a[2]>=1)?0:1)"; then
  printf '%s\n' 'Node.js 24.14.1 or later is required.' >&2
  exit 1
fi
exec node "$dir/app/packages/character-core/bin/companion-local.mjs" "$dir/preview-data"
