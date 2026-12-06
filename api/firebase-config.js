module.exports = function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method && req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const apiKey = process.env.FIREBASE_API_KEY || "";
  const projectId = process.env.FIREBASE_PROJECT_ID || "";
  if (!apiKey || !projectId) {
    return res.status(200).json({ configured: false });
  }
  const turnUrl = process.env.WEBRTC_TURN_URL || "";
  const iceServers = turnUrl
    ? [
        {
          urls: turnUrl.split(",").map((u) => u.trim()).filter(Boolean),
          ...(process.env.WEBRTC_TURN_USERNAME ? { username: process.env.WEBRTC_TURN_USERNAME } : {}),
          ...(process.env.WEBRTC_TURN_CREDENTIAL ? { credential: process.env.WEBRTC_TURN_CREDENTIAL } : {})
        }
      ]
    : [];
  return res.status(200).json({
    configured: true,
    apiKey,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || "",
    appId: process.env.FIREBASE_APP_ID || "",
    iceServers
  });
};
