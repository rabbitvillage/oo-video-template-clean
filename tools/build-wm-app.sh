#!/bin/sh
# 做出「OO 水印」應用程式：apps/OO 水印.app（FR-043）
# ------------------------------------------------------------
# 用法：sh tools/build-wm-app.sh
# 原始碼在 apps/wm/OOWatermark.swift。改了原始碼之後再執行一次就會覆蓋成新的。
# 做好之後在 Finder 打開 apps 資料夾，雙擊「OO 水印」就能用；想放到「應用程式」資料夾也可以，它會記得專案在哪裡。
# 需要：Xcode 的命令列工具（swiftc）、node。不連網路、不改這台 Mac 的任何設定；只在 apps/ 底下寫檔案。
ROOT=$(cd "$(dirname "$0")/.." && pwd)
APP="$ROOT/apps/OO 水印.app"
SRC="$ROOT/apps/wm/OOWatermark.swift"
NODE=$(command -v node)
[ -z "$NODE" ] && { echo '找不到 node。'; exit 1; }
# 這個版本的設定（instance.config.json）：應用程式的識別碼與要連的網址。母版沒填就停下來
APP_ID=$(node "$ROOT/tools/instance.mjs" get appId) || exit 1
SITE="https://$(node "$ROOT/tools/instance.mjs" get domain)" || exit 1
command -v swiftc > /dev/null || { echo '找不到 swiftc。安裝 Xcode 的命令列工具：xcode-select --install'; exit 1; }

mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" || exit 1
echo '編譯…'
swiftc -O -swift-version 5 -parse-as-library -target arm64-apple-macos14.0 -o "$APP/Contents/MacOS/OOWatermark" "$SRC" || { echo '編譯沒有成功。'; exit 1; }

echo '畫圖示…'
WORK=$(mktemp -d "${TMPDIR:-/tmp}/oo-wm-icon-XXXXXX") || exit 1
SET="$WORK/AppIcon.iconset"
mkdir "$SET"
"$APP/Contents/MacOS/OOWatermark" --make-icon "$WORK/icon.png" || { echo '圖示畫不出來。'; exit 1; }
for s in 16 32 128 256 512; do
  sips -z $s $s "$WORK/icon.png" --out "$SET/icon_${s}x${s}.png" > /dev/null
  d=$((s * 2))
  sips -z $d $d "$WORK/icon.png" --out "$SET/icon_${s}x${s}@2x.png" > /dev/null
done
iconutil -c icns "$SET" -o "$APP/Contents/Resources/AppIcon.icns" || { echo '圖示轉不了格式。'; exit 1; }
# 暫時的圖示檔逐一刪掉（只刪這裡剛做的）
for f in "$SET"/*.png; do rm "$f"; done
rmdir "$SET"
rm "$WORK/icon.png"
rmdir "$WORK"

cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>$APP_ID</string>
  <key>CFBundleName</key><string>OO 水印</string>
  <key>CFBundleDisplayName</key><string>OO 水印</string>
  <key>CFBundleExecutable</key><string>OOWatermark</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>$(date +%Y%m%d%H%M)</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.video</string>
  <key>OOProjectRoot</key><string>$ROOT</string>
  <key>OONodePath</key><string>$NODE</string>
  <key>OOSite</key><string>$SITE</string>
</dict>
</plist>
EOF

# 只在這台 Mac 上用：簽一個本機用的簽章（沒有這一步，macOS 不讓它跳通知）
codesign --force --sign - "$APP" > /dev/null 2>&1 || echo '提醒：簽章沒有成功，程式還是能用，但可能跳不出通知。'
echo "做好了：$APP"
