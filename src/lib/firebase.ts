import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = () => signOut(auth);

// Sign-in tokens survive a page refresh. The admin one ends with the browser tab.
const ADMIN_KEY = 'ifc_admin_token';
// Only a note that a login cookie exists. The login itself is in an httpOnly cookie that this code can't read.
const PHONE_SESSION_KEY = 'ifc_phone_session';
const TWO_FACTOR_KEY = 'ifc_admin_2fa';

function readToken(kind: 'localStorage' | 'sessionStorage', key: string): string | null {
  try {
    return window[kind].getItem(key);
  } catch {
    return null;
  }
}

function writeToken(kind: 'localStorage' | 'sessionStorage', key: string, token: string | null) {
  try {
    if (token) window[kind].setItem(key, token);
    else window[kind].removeItem(key);
  } catch {
    // storage is blocked: the token still works until the page is refreshed
  }
}

let inMemoryAdminToken: string | null = readToken('sessionStorage', ADMIN_KEY);
let phoneSession = readToken('localStorage', PHONE_SESSION_KEY) === '1';
writeToken('localStorage', 'ifc_user_token', null); // older versions kept the login itself here

export function setInMemoryAdminToken(token: string | null) {
  inMemoryAdminToken = token;
  writeToken('sessionStorage', ADMIN_KEY, token);
}

let twoFactorProof: string | null = readToken('sessionStorage', TWO_FACTOR_KEY);

/** Shows the server that the authenticator code was entered. Ends with the browser tab, like the admin token. */
export function setTwoFactorProof(proof: string | null) {
  twoFactorProof = proof;
  writeToken('sessionStorage', TWO_FACTOR_KEY, proof);
}

export function getInMemoryAdminToken(): string | null {
  return inMemoryAdminToken;
}

export function setPhoneSession(active: boolean) {
  phoneSession = active;
  writeToken('localStorage', PHONE_SESSION_KEY, active ? '1' : null);
}

export function hasPhoneSession(): boolean {
  return phoneSession;
}

/** Removes the login cookie. */
export async function endPhoneSession() {
  setPhoneSession(false);
  const res = await fetch('/api/auth/logout', { method: 'POST' });
  if (!res.ok) throw new Error('Unable to sign out. Please try again.');
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  const headers = new Headers(init.headers);

  if (inMemoryAdminToken && input.startsWith('/api/admin/')) {
    headers.set('Authorization', `Bearer ${inMemoryAdminToken}`);
  } else if (phoneSession) {
    // the browser adds the login cookie
  } else if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  } else if (inMemoryAdminToken) {
    headers.set('Authorization', `Bearer ${inMemoryAdminToken}`);
  } else {
    throw new Error('Authentication required. Please sign in.');
  }

  if (twoFactorProof) headers.set('X-Admin-2fa', twoFactorProof);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export async function optionalAuthFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  const headers = new Headers(init.headers);

  if (phoneSession) {
    // the browser adds the login cookie
  } else if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  } else if (inMemoryAdminToken) {
    headers.set('Authorization', `Bearer ${inMemoryAdminToken}`);
  }

  if (twoFactorProof) headers.set('X-Admin-2fa', twoFactorProof);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
