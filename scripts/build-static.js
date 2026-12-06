const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "lib"), { recursive: true });

for (const file of [
  "index.html",
  "style.css",
  "app.js",
  "manifest.webmanifest",
  "sw.js",
  "icon.svg",
  "pwa-192x192.png",
  "pwa-512x512.png",
  "pwa-maskable-512x512.png",
  "apple-touch-icon.png"
]) {
  fs.copyFileSync(path.join(rootDir, file), path.join(outDir, file));
}

fs.copyFileSync(
  path.join(rootDir, "lib", "sayseone-core.js"),
  path.join(outDir, "lib", "sayseone-core.js")
);
fs.copyFileSync(
  path.join(rootDir, "lib", "sayseone-rtc.js"),
  path.join(outDir, "lib", "sayseone-rtc.js")
);
fs.copyFileSync(
  path.join(rootDir, "lib", "sayseone-logos.js"),
  path.join(outDir, "lib", "sayseone-logos.js")
);

console.log("Built static assets into dist/");
