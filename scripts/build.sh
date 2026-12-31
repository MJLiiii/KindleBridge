#!/usr/bin/env bash
# Build the installable plugin: build/kindlebridge-VERSION.xpi
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' addon/manifest.json)
mkdir -p build
file="$PWD/build/kindlebridge-$version.xpi"
rm -f "$file"
(cd addon && find . -type f ! -name '.*' | LC_ALL=C sort | zip -qX "$file" -@)
echo "$file"
