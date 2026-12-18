import { getFirestore } from "firebase/firestore";
import { app, payrollApp } from "./firebase.js";

export const db = getFirestore(app);
export const payrollDb = getFirestore(payrollApp);
export {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
