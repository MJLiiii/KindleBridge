#!/usr/bin/env bash
# Put the website together: build/site
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf build/site
mkdir -p build
cp -R site build/site
cp addon/content/icon.svg docs/settings.png build/site/
echo "$PWD/build/site"
