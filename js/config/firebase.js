import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const productionFirebaseConfig = {
  apiKey: "AIzaSyCNYxLFDV9HHpYztb6PH8wmuhbpiq7m1AU",
  authDomain: "empulse-1c521.firebaseapp.com",
  projectId: "empulse-1c521",
  storageBucket: "empulse-1c521.firebasestorage.app",
  messagingSenderId: "181166887488",
  appId: "1:181166887488:web:5cab6244fa1e0de3c4c5a5",
  measurementId: "G-LG714JG8NL"
};

const stagingFirebaseConfig = {
  apiKey: "AIzaSyAgEqkm6QutH6Saev43UUyybcImf-o8afE",
  authDomain: "empulse-stageing.firebaseapp.com",
  projectId: "empulse-stageing",
  storageBucket: "empulse-stageing.firebasestorage.app",
  messagingSenderId: "881899465261",
  appId: "1:881899465261:web:ec8d67b949f664ecca66a4",
  measurementId: "G-DB25CNQG6N"
};

const isLocalHost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const isTestSite = /^\/EMpulse-test(?:\/|$)/i.test(window.location.pathname);
const firebaseConfig = isLocalHost || isTestSite
  ? stagingFirebaseConfig
  : productionFirebaseConfig;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export {
  app,
  auth,
  db,
  googleProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  signOut,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp
};
export const functions = getFunctions(app); // eventueel met regio, bijv. getFunctions(app, "europe-west1")
export { httpsCallable };