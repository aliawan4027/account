import { deleteApp, initializeApp } from "firebase/app";
import { createUserWithEmailAndPassword, getAuth, signOut } from "firebase/auth";

// Firebase web configuration identifies the project; access is enforced by
// Firebase Authentication and firestore.rules, not by keeping this public config secret.
const firebaseConfig = {
  apiKey: "AIzaSyBp1oZHIOLEU2WPx8xSJWJtp9jQqOeiI2M",
  authDomain: "accounts-b8f3d.firebaseapp.com",
  projectId: "accounts-b8f3d",
  storageBucket: "accounts-b8f3d.firebasestorage.app",
  messagingSenderId: "968509552781",
  appId: "1:968509552781:web:b13e58fcb6f6f6a9fb8ac4",
  measurementId: "G-VF4YY0EVVX",
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export { app };

// Create a user through a temporary Firebase app so the CEO's active session
// stays signed in. Passwords are only passed to Firebase Auth and never saved.
export async function createAuthLogin(email, password) {
  const secondaryApp = initializeApp(firebaseConfig, `account-provision-${crypto.randomUUID()}`);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const credential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    return { uid: credential.user.uid, email: credential.user.email || email };
  } finally {
    await signOut(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp);
  }
}
