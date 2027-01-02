#!/usr/bin/env node
// The small app bundle around a Touch ID helper of the Mac (native/macguard.swift, native/loginskey.swift). macOS takes
// the name and the icon of its Touch ID sheet from the program that asks: a plain binary shows its file name and a
// generic icon ("taskdesk-logins"), a bundle the name and icon of its Info.plist. So each helper sits in a bundle that
// says Dreamshift, while its file names, ids and signature stay (docs/logins.md, `.claude/rules/mac-guard.md`).
//
//   node scripts/mac-helper-app.mjs <bundle.app> <bundle id> <executable> [version]
//
// writes Contents/Info.plist and the icon; the caller puts the executable into Contents/MacOS. Used by
// scripts/desktop-mac.mjs (the desktop app) and scripts/install.sh (a checkout). A checkout fetches the signed logins
// helper of a release only when native/loginskey.swift changed: a change here alone reaches it with the next of those.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HELPER_NAME = 'Dreamshift';
const ICON = 'Dreamshift.icns';

/** The bundle's Info.plist. Pure. */
export function helperInfoPlist({ id, exe, version = '1.0' }) {
  const clean = (s) => String(s).replace(/[^0-9A-Za-z.+-]/g, '');
  const v = clean(version);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${clean(id)}</string>
  <key>CFBundleName</key><string>${HELPER_NAME}</string>
  <key>CFBundleDisplayName</key><string>${HELPER_NAME}</string>
  <key>CFBundleIconFile</key><string>${ICON}</string>
  <key>CFBundleExecutable</key><string>${clean(exe)}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${v}</string>
  <key>CFBundleVersion</key><string>${v}</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
`;
}

/** Info.plist and icon into `bundle`. */
export function writeHelperApp(bundle, { id, exe, version, root = ROOT }) {
  const contents = path.join(bundle, 'Contents');
  fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true });
  fs.writeFileSync(path.join(contents, 'Info.plist'), helperInfoPlist({ id, exe, version }));
  fs.copyFileSync(path.join(root, 'assets', ICON), path.join(contents, 'Resources', ICON));
}

// Not only its own start: `node -e` with arguments imports it too, and argv[1] is then no file.
if (fs.existsSync(process.argv[1] ?? '') && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [bundle, id, exe, version] = process.argv.slice(2);
  if (!bundle || !id || !exe) {
    console.error('Usage: mac-helper-app.mjs <bundle.app> <bundle id> <executable> [version]');
    process.exit(2);
  }
  writeHelperApp(bundle, { id, exe, version });
}
