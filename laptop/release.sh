#!/usr/bin/env bash
# Builds the version for the owner's Windows laptop: laptop/release.sh <number, one higher than the last>
set -euo pipefail
V=${1:?Usage: laptop/release.sh <version number>}
NODE=v22.24.0
cd "$(dirname "$0")/.."
OUT=build/laptop REL=build/laptop-v$V
mkdir -p "$OUT"

if [ ! -f "$OUT/node.exe" ]; then
  curl -fsSL "https://nodejs.org/dist/$NODE/win-x64/node.exe" -o "$OUT/node.exe.part"
  SUM=$(curl -fsSL "https://nodejs.org/dist/$NODE/SHASUMS256.txt" | awk '$2 == "win-x64/node.exe" { print $1 }')
  echo "$SUM  $OUT/node.exe.part" | sha256sum -c --quiet
  curl -fsSL "https://raw.githubusercontent.com/nodejs/node/$NODE/LICENSE" -o "$OUT/node-LICENSE.txt"
  mv "$OUT/node.exe.part" "$OUT/node.exe"
fi

npx vite build
node laptop/build.mjs

# The start file joins the 20 MB parts again, unpacks them once and removes what older versions left in "setup"
rm -rf "$REL" && mkdir -p "$REL"
(cd "$OUT" && zip -qr -1 - .) > "$REL/demo.zip"
sha256sum "$REL/demo.zip"
split -b 20M -d -a1 "$REL/demo.zip" "$REL/v${V}part"
rm "$REL/demo.zip"
PARTS=$(ls "$REL" | wc -l)
[ "$PARTS" = 5 ] || { echo "laptop/start.bat expects 5 parts, but there are $PARTS"; exit 1; }
OLD='"setup\\part0" "setup\\part1" "setup\\part2" "setup\\demo.zip" "setup\\demo-v'$V'.zip"'
for ((i = 2; i < V; i++)); do OLD+=' "setup\\v'$i'part*" "setup\\demo-v'$i'.zip"'; done
sed "s#@OLD_FILES@#$OLD#; s#@V@#$V#g" laptop/start.bat > "$REL/Machinzo Start.bat"
cp laptop/two-step-reset.bat "$REL/Machinzo 2-Step Reset.bat"
ls -l "$REL"
