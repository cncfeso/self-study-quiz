#!/bin/bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
out=$(mkdir -p "$1" && cd "$1" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root/quiz-site"
version=$(node -p "require('./package.json').version")
app="$tmp/Applications/自主刷题.app"
bin="$app/Contents/MacOS"
helpers="$app/Contents/Helpers"
res="$app/Contents/Resources"
mkdir -p "$bin" "$res" "$helpers" "$tmp/Quiz.iconset"
sed "s/VERSION_HERE/$version/g" "$root/macos/Info.plist" > "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist"

for cpu in arm64 x86_64; do
  xcrun swiftc -parse-as-library -swift-version 5 -O -target "$cpu-apple-macosx14.0" \
    -framework AppKit -framework WebKit "$root/macos/main.swift" -o "$tmp/Quiz-$cpu"
done
lipo -create "$tmp/Quiz-arm64" "$tmp/Quiz-x86_64" -output "$bin/Quiz"

nodever=24.24.0
for arch in arm64 x64; do
  file="node-v$nodever-darwin-$arch.tar.gz"
  if [[ "$arch" = arm64 ]]; then
    digest=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
  else
    digest=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
  fi
  (
    cd "$tmp"
    curl -fsSL --retry 4 -o "$file" "https://nodejs.org/dist/v$nodever/$file"
    echo "$digest  $file" | shasum -a 256 -c -
    tar -xzf "$file" "node-v$nodever-darwin-$arch/bin/node" "node-v$nodever-darwin-$arch/LICENSE"
  )
done
cp "$tmp/node-v$nodever-darwin-arm64/LICENSE" "$res/LICENSE-node.txt"
lipo -create "$tmp/node-v$nodever-darwin-arm64/bin/node" "$tmp/node-v$nodever-darwin-x64/bin/node" -output "$helpers/quiz-node"
chmod 755 "$helpers/quiz-node" "$bin/Quiz"
codesign --force --sign - --identifier com.cncfeso.selfstudyquiz.node "$helpers/quiz-node"
for file in "$bin/Quiz" "$helpers/quiz-node"; do
  lipo "$file" -verify_arch arm64 x86_64
  lipo -info "$file"
done
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
pnpm run stage "$res/runtime"
node scripts/icons.mjs "$tmp/icons"
for n in 16 32 128 256 512; do
  cp "$tmp/icons/$n.png" "$tmp/Quiz.iconset/icon_""$n""x$n.png"
  cp "$tmp/icons/$((n*2)).png" "$tmp/Quiz.iconset/icon_""$n""x$n@2x.png"
done
iconutil -c icns -o "$res/Quiz.icns" "$tmp/Quiz.iconset"
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
name="self-study-quiz-$version-macos-universal.pkg"
pkgbuild --component "$app" --install-location /Applications \
  --identifier com.cncfeso.selfstudyquiz.pkg --version "$version" "$tmp/component.pkg"
productbuild --synthesize --package "$tmp/component.pkg" "$tmp/Distribution"
# Synthesized distributions may omit the title entirely. Preserve productbuild's
# universal architecture declarations and prevent installation on older systems.
node --input-type=commonjs - "$tmp/Distribution" <<'JS'
const fs = require('node:fs');
const file = process.argv[2];
let xml = fs.readFileSync(file, 'utf8');
if (!xml.includes('<installer-gui-script ') || !xml.includes('arm64') || !xml.includes('x86_64'))
  throw new Error('Invalid universal installer metadata');
xml = xml.replace(/<title>[^<]*<\/title>/, '').replace(
  /<installer-gui-script [^>]*>/,
  '$&\n    <title>自主刷题</title>\n    <volume-check><allowed-os-versions>' +
  '<os-version min="14.0"/></allowed-os-versions></volume-check>'
);
fs.writeFileSync(file, xml);
JS
productbuild --distribution "$tmp/Distribution" --package-path "$tmp" "$out/$name"
shasum -a 256 "$out/$name"
