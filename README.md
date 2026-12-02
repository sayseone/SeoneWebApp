# SaySeone

Minimal dark photo-sharing app using Firebase Authentication and Firestore with signed Cloudinary uploads.

## Deploy to Vercel
Import this repository with the project root set to `/`. The app is a static site at the repository root; `api/cloudinary-signature.js` is a Vercel serverless function. Add `CLOUDINARY_URL` as a server-side environment variable for Production and Preview. Never commit real credentials.

## Firebase
Enable Email/Password Authentication and create Firestore. Review and publish `firestore.rules` in the Firebase Console, or run `firebase deploy --only firestore:rules` after configuring Firebase CLI access.

## Local development
Serve the root directory with a static HTTP server. The signed Cloudinary endpoint requires a Vercel-compatible runtime and `CLOUDINARY_URL`.
