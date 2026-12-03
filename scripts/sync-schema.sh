#!/usr/bin/env bash
# Extracts the official schema of every pinned Terraform provider and writes the
# subset used by the catalog, plus a dependency lock file with hashes for every
# common platform. Run after changing a provider version in
# src/catalog/<provider>/provider.json.
#
# Usage: scripts/sync-schema.sh [provider-dir-name ...]   (default: all)
# Requirements: terraform >= 1.5, node, network access to registry.terraform.io.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ "$#" -eq 0 ]; then
  set -- $(cd "$ROOT/src/catalog" && for d in */; do [ -f "$d/provider.json" ] && echo "${d%/}"; done)
fi

for NAME in "$@"; do
  DIR="$ROOT/src/catalog/$NAME"
  SOURCE="$(node -p "require('$DIR/provider.json').source")"
  VERSION="$(node -p "require('$DIR/provider.json').version")"
  LOCAL="${SOURCE##*/}"
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT

  cat > "$WORK/versions.tf" <<TF
terraform {
  required_providers {
    $LOCAL = {
      source  = "$SOURCE"
      version = "$VERSION"
    }
  }
}
TF

  echo "Provider $SOURCE $VERSION"
  terraform -chdir="$WORK" init -input=false -backend=false -no-color > /dev/null
  terraform -chdir="$WORK" providers schema -json > "$WORK/schema.json"
  terraform -chdir="$WORK" providers lock -no-color \
    -platform=linux_amd64 -platform=linux_arm64 \
    -platform=darwin_amd64 -platform=darwin_arm64 \
    -platform=windows_amd64 > /dev/null

  TF_VERSION="$(terraform version -json | node -p "JSON.parse(require('fs').readFileSync(0)).terraform_version")"
  node "$ROOT/scripts/filter-schema.mjs" "$WORK/schema.json" "$DIR" "$SOURCE" "$VERSION" "$TF_VERSION" > "$DIR/schema.json"
  cp "$WORK/.terraform.lock.hcl" "$DIR/terraform.lock.hcl"
  echo "Wrote $DIR/schema.json and $DIR/terraform.lock.hcl"
  rm -rf "$WORK"
  trap - EXIT
done
