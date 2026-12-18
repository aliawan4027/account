import { deleteApp, getApps, initializeApp } from "firebase/app";
import { browserSessionPersistence, createUserWithEmailAndPassword, getAuth, setPersistence, signInWithEmailAndPassword, signOut } from "firebase/auth";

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

const payrollFirebaseConfig = {
  apiKey: "AIzaSyD-DhctGFdIg-lyZ_MWJ4-EX8nCaSVotck",
  authDomain: "accounts-2-68559.firebaseapp.com",
  projectId: "accounts-2-68559",
  storageBucket: "accounts-2-68559.firebasestorage.app",
  messagingSenderId: "924396138434",
  appId: "1:924396138434:web:426af2abf991625334705b",
  measurementId: "G-PW6CHVF3QS",
};
export const PAYROLL_DB2_EMAILS = [
  "faraz@preciseway.com.au", "shahid@preciseway.com.au", "ayaz@preciseway.com.au",
  "farhan@preciseway.com.au", "ifrah@preciseway.com.au",
];
const payrollApp = getApps().find((existingApp) => existingApp.name === "payroll-db2")
  || initializeApp(payrollFirebaseConfig, "payroll-db2");
export const payrollAuth = getAuth(payrollApp);
export { payrollApp };

// DB2 has its own Authentication user pool. Reuse the signed-in user's credentials
// to create their DB2 login once, then sign in on later visits. Passwords are sent
// directly to Firebase Auth and are never stored by the app.
export async function connectPayrollAuth(email, password) {
  await setPersistence(payrollAuth, browserSessionPersistence);
  const normalizedEmail = email.trim().toLowerCase();
  if (!PAYROLL_DB2_EMAILS.includes(normalizedEmail)) throw new Error("This account is not approved for the payroll database.");
  try {
    return await createUserWithEmailAndPassword(payrollAuth, normalizedEmail, password);
  } catch (error) {
    if (error?.code !== "auth/email-already-in-use") throw error;
    return signInWithEmailAndPassword(payrollAuth, normalizedEmail, password);
  }
}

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
