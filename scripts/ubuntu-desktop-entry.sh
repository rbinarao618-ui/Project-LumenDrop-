#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPS_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"
SVG_ICON_DIR="${HOME}/.local/share/icons/hicolor/scalable/apps"

mkdir -p "${APPS_DIR}" "${ICON_DIR}" "${SVG_ICON_DIR}"

cp "${APP_DIR}/public/pwa-512x512.png" "${ICON_DIR}/lumendrop.png"
cp "${APP_DIR}/public/icon.svg" "${SVG_ICON_DIR}/lumendrop.svg"

cat > "${APPS_DIR}/lumendrop.desktop" <<EOF
[Desktop Entry]
Name=LumenDrop
Comment=MilkDrop WebGL2/WebGPU Music Visualizer & Video Exporter
GenericName=Music Visualizer
Exec=/usr/bin/env bash -lc 'cd "${APP_DIR}" && npm run desktop:run -- %F'
Icon=${ICON_DIR}/lumendrop.png
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Music;Player;
Keywords=music;visualizer;milkdrop;lyrics;shaders;audio;
StartupNotify=true
StartupWMClass=LumenDrop
MimeType=audio/mpeg;audio/wav;audio/flac;audio/ogg;audio/mp4;audio/aac;audio/opus;audio/webm;text/plain;
EOF

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${APPS_DIR}" || true
fi

echo "Installed LumenDrop desktop entry at ${APPS_DIR}/lumendrop.desktop"
