import { initializeApp, getApps } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  Firestore,
  connectFirestoreEmulator,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';

const firebaseConfig = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'uctarna-sandbox-7f29' ? {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: 'uctarna-sandbox-7f29',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
} : {
  apiKey: 'AIzaSyAgpiNUApg_z3T98WnQem5Y6T9EOx6U_r4',
  authDomain: 'prodejni-system-uctarna.firebaseapp.com',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_EMULATORS === '1' ? 'demo-uctarna-sandbox' : 'prodejni-system-uctarna',
  storageBucket: 'prodejni-system-uctarna.firebasestorage.app',
  messagingSenderId: '789375134911',
  appId: '1:789375134911:web:8f0fcfbbc57f852f6e2a0a',
  measurementId: 'G-7Y0V0WVWJP',
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

export const auth = getAuth(app);

function initDb(): Firestore {
  if (typeof window === 'undefined') {
    return getFirestore(app);
  }

  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    // HMR nebo druhý import — Firestore už může být inicializovaný.
    return getFirestore(app);
  }
}

export const db = initDb();

// Místní vývoj proti emulátorům; v produkčním sestavení se tahle větev vynechá.
if (process.env.NEXT_PUBLIC_FIREBASE_EMULATORS === '1') {
  try {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8099);
  } catch {
    // Opakovaný import po HMR.
  }
}

export default app;
