const path = require("node:path");
const express = require("express");
const cloudinarySignatureHandler = require("./api/cloudinary-signature");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

app.disable("x-powered-by");
app.use(express.json());

app.get("/api/firebase-config", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const apiKey = process.env.FIREBASE_API_KEY || "";
  const projectId = process.env.FIREBASE_PROJECT_ID || "";
  if (!apiKey || !projectId) {
    return res.json({ configured: false });
  }
  return res.json({
    configured: true,
    apiKey,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || "",
    appId: process.env.FIREBASE_APP_ID || ""
  });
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

app.get(["/", "/index.html"], (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`SaySeone server listening on http://${HOST}:${PORT}`);
});
