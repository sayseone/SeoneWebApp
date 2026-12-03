const path = require("node:path");
const express = require("express");
const cloudinarySignatureHandler = require("./api/cloudinary-signature");
const firebaseConfigHandler = require("./api/firebase-config");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

app.disable("x-powered-by");
app.use(express.json());

app.get("/api/firebase-config", (req, res) => {
  return firebaseConfigHandler(req, res);
});

app.all("/api/cloudinary-signature", (req, res) => {
  return cloudinarySignatureHandler(req, res);
});

app.use("/lib", express.static(path.join(__dirname, "lib")));
app.use("/src/assets/images", express.static(path.join(__dirname, "src", "assets", "images")));

app.get("/style.css", (_req, res) => {
  res.sendFile(path.join(__dirname, "style.css"));
});

app.get("/app.js", (_req, res) => {
  res.sendFile(path.join(__dirname, "app.js"));
});

app.get("/manifest.webmanifest", (_req, res) => {
  res.type("application/manifest+json");
  res.sendFile(path.join(__dirname, "manifest.webmanifest"));
});

app.get("/sw.js", (_req, res) => {
  res.setHeader("Service-Worker-Allowed", "/");
  res.sendFile(path.join(__dirname, "sw.js"));
});

app.get(
  [
    "/icon.svg",
    "/pwa-192x192.png",
    "/pwa-512x512.png",
    "/pwa-maskable-512x512.png",
    "/apple-touch-icon.png"
  ],
  (req, res) => {
    res.sendFile(path.join(__dirname, req.path.slice(1)));
  }
);

app.get(["/", "/index.html"], (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`SaySeone server listening on http://${HOST}:${PORT}`);
});
