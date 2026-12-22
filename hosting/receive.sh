#!/usr/bin/env bash
# Installed on the host as the restricted deploy key's forced command.
set -euo pipefail
umask 022
name="${SSH_ORIGINAL_COMMAND:-}"
[[ "$name" =~ ^[0-9a-f]{40}-[0-9]+-[0-9]+$ ]] || exit 64
base=/srv/orbital
cd "$base"
exec 9>"$base/deploy.lock"
flock -n 9
# Only the current and rollback releases need to survive the next upload.
for dir in "$base"/releases/*; do
  [[ -d "$dir" && ! -L "$dir" && "${dir##*/}" =~ ^[0-9a-f]{40}-[0-9]+-[0-9]+$ ]] || continue
  [[ "$dir" == "$(readlink "$base/current" || true)" || "$dir" == "$(readlink "$base/previous" || true)" ]] && continue
  rm -rf --one-file-system -- "$dir"
done
mkdir "$base/releases/$name"
cd "$base/releases/$name"
tar --no-same-owner -xzf -
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
node hosting/activate.mjs "$name"
