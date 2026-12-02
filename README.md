# SaySeone

Minimal dark photo-sharing app using Firebase Authentication and Firestore with signed Cloudinary uploads.

## Deploy to Vercel
Import this repository with the project root set to `/`. `vercel.json` runs `npm run build` to output static files to `dist/` and deploys `/api/firebase-config.js` and `/api/cloudinary-signature.js` as Vercel serverless functions. Add `CLOUDINARY_URL`, `FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID` (and optional `FIREBASE_AUTH_DOMAIN`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`) as environment variables in Vercel for Production and Preview. Never commit real credentials.

## Firebase
Enable Email/Password Authentication and create Firestore. Review and publish `firestore.rules` in the Firebase Console, or run `firebase deploy --only firestore:rules` after configuring Firebase CLI access.

## Local development
Run `npm run dev` (or `npm start`) to launch the Express server on port 3000 with `/api/firebase-config` and `/api/cloudinary-signature`.
