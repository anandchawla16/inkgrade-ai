# InkGrade AI — Firebase Setup Guide

InkGrade AI is wired for **Firebase Authentication**, **Cloud Firestore**, and **FastAPI Firebase Admin SDK** token verification. Until you add your keys, the app runs gracefully in local **Demo Mode** (`localStorage` + local backend).

---

## 1. Create a Firebase Project
1. Open the [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
2. Name your project (e.g. `inkgrade-mvp`) and finish creating it (Google Analytics is optional).

## 2. Enable Authentication (Spark Free Tier — No Credit Card)
1. Go to **Build → Authentication → Get started**.
2. Under **Sign-in method**, enable:
   - **Email/Password**
   - **Google** (choose a project support email and save)
3. Under **Authentication → Settings → Authorized domains**, ensure `localhost` and `127.0.0.1` are listed (plus your production domain when deployed).

## 3. Create Cloud Firestore & Apply Security Rules
1. Go to **Build → Firestore Database → Create database**.
2. Pick a region close to your users and start in **Production mode**.
3. Open the **Rules** tab and paste the rules from [`firestore.rules`](./firestore.rules) so each signed-in teacher can only read/write their own `/users/{uid}/...` data:
   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{userId}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == userId;
       }
       match /{document=**} {
         allow read, write: if false;
       }
     }
   }
   ```
4. Click **Publish**.

## 4. Add Your Web App Config (Frontend)
1. In **Project Settings (⚙️) → General → Your apps**, click the **Web (`</>`)** icon to register a web app.
2. Copy the `firebaseConfig` fields (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`).
3. Configure them using **either** method:
   - **Recommended (`.env`):** Copy `.env.example` to `.env` and fill in `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`.
   - **Or directly in JS:** Paste them into [`static/assets/firebase-config.js`](./static/assets/firebase-config.js).

## 5. Add a Service Account Key (FastAPI Admin SDK)
1. In **Project Settings (⚙️) → Service accounts**, click **Generate new private key** and download the JSON file.
2. Save it securely outside git (for example `firebase-service-account.json` in the project root — make sure `.gitignore` excludes it, or store it outside the repo).
3. In your `.env` file, set:
   ```env
   FIREBASE_SERVICE_ACCOUNT_JSON=firebase-service-account.json
   FIREBASE_AUTH_REQUIRED=false
   ```
   - Set `FIREBASE_AUTH_REQUIRED=true` when you want `/api/grade` and `/api/ask-teacher` to reject requests without a valid `Authorization: Bearer <firebase-id-token>` header.

## 6. Verify Everything Works
1. Start the server: `python app.py`
2. Check backend status at `GET http://localhost:8090/api/config` — confirm `firebase.admin_enabled: true` and `firebase.web_configured: true`.
3. Open `http://localhost:8090/login.html`, sign up or click **Continue with Google**, create a class on `classes.html`, and verify your documents appear under `/users/<your-uid>/classes` in Firestore.
4. Check `GET http://localhost:8090/api/auth/me` with a signed-in session (via `InkGradeFirebase.verifyBackendAuth()` in DevTools console) to confirm `authenticated: true`.
