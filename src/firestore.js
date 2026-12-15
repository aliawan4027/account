import { getFirestore } from "firebase/firestore";
import { app } from "./firebase.js";

export const db = getFirestore(app);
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
