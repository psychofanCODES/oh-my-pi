#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_NAME="OMPWatcherMenuBar"
APP_BUNDLE="${SCRIPT_DIR}/dist.noindex/${APP_NAME}.app"

echo "Building ${APP_NAME} (macOS 14+ native menu-bar watcher)..."
cd "${SCRIPT_DIR}"

swift build -c release

mkdir -p "${SCRIPT_DIR}/dist.noindex"
touch "${SCRIPT_DIR}/dist.noindex/.metadata_never_index"
rm -rf "${APP_BUNDLE}"
mkdir -p "${APP_BUNDLE}/Contents/MacOS"
mkdir -p "${APP_BUNDLE}/Contents/Resources"

cp "${SCRIPT_DIR}/.build/release/${APP_NAME}" "${APP_BUNDLE}/Contents/MacOS/${APP_NAME}"
chmod +x "${APP_BUNDLE}/Contents/MacOS/${APP_NAME}"

cat << 'EOF' > "${APP_BUNDLE}/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDisplayName</key>
    <string>OMP Watcher</string>
    <key>CFBundleName</key>
    <string>OMP Watcher</string>
    <key>CFBundleIdentifier</key>
    <string>com.psychofan.OMPWatcherMenuBar</string>
    <key>CFBundleExecutable</key>
    <string>OMPWatcherMenuBar</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>1.0.0</string>
    <key>CFBundleVersion</key>
    <string>1.0.0</string>
    <key>LSMinimumSystemVersion</key>
    <string>14.0</string>
    <key>LSUIElement</key>
    <true/>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>
EOF

if [[ "$(uname -s)" == "Darwin" ]]; then
    codesign --force --deep --sign - "${APP_BUNDLE}"
fi

echo "Built: ${APP_BUNDLE}"
