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

export MACOSX_DEPLOYMENT_TARGET=14.0
export CARGO_TARGET_DIR="$tmp/target"
rustup target add x86_64-apple-darwin aarch64-apple-darwin wasm32-unknown-unknown
python3 "$root/tools/pdfium.py" mac-univ
pdfium="$root/vendor-pdfium/mac-univ"
mkdir -p "$app/Contents/Frameworks" "$res/licenses" "$res/runtime"
pdf="$app/Contents/Frameworks/libpdfium.dylib"
cp "$pdfium/lib/libpdfium.dylib" "$pdf"
cp "$pdfium/LICENSE" "$res/licenses/PDFium.txt"
cp -R "$pdfium/licenses" "$res/licenses/pdfium"
cp "$root/THIRD_PARTY_NOTICES.md" "$res/licenses/"
export QUIZ_PDFIUM="$pdfium/lib/libpdfium.dylib"
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm test
for cpu in aarch64 x86_64; do
  cargo build --locked --release --bin quiz-engine --target "$cpu-apple-darwin"
done
lipo -create "$tmp/target/aarch64-apple-darwin/release/quiz-engine" \
             "$tmp/target/x86_64-apple-darwin/release/quiz-engine" -output "$helpers/quiz-engine"
chmod 755 "$helpers/quiz-engine" "$bin/Quiz" "$pdf"
codesign --force --sign - --identifier com.cncfeso.selfstudyquiz.engine "$helpers/quiz-engine"
codesign --force --sign - --identifier com.cncfeso.selfstudyquiz.pdfium "$pdf"
for file in "$bin/Quiz" "$helpers/quiz-engine" "$pdf"; do
  lipo "$file" -verify_arch arm64 x86_64
  lipo -info "$file"
done
cp -R dist "$res/runtime/dist"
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
