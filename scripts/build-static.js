const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "lib"), { recursive: true });

for (const file of ["index.html", "style.css", "app.js"]) {
  fs.copyFileSync(path.join(rootDir, file), path.join(outDir, file));
}

fs.copyFileSync(
  path.join(rootDir, "lib", "sayseone-core.js"),
  path.join(outDir, "lib", "sayseone-core.js")
);

console.log("Built static assets into dist/");
