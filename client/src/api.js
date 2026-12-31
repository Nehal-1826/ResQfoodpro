import { handleLocalFallback } from './localDemoBackend';

export const API_ORIGIN = import.meta.env.VITE_API_BASE
  ? import.meta.env.VITE_API_BASE.replace(/\/$/, '')
  : '';

const API_BASE = API_ORIGIN ? `${API_ORIGIN}/api` : '/api';

export function getToken() {
  return localStorage.getItem('resqfood_token');
}

export function setToken(token) {
  if (token) localStorage.setItem('resqfood_token', token);
  else localStorage.removeItem('resqfood_token');
}

export async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };

  try {
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      if (!API_ORIGIN && import.meta.env.VITE_ENABLE_DEMO_FALLBACK === 'true') {
        return await handleLocalFallback(path, options);
      }
      throw new Error('Backend API returned non-JSON response. Ensure VITE_API_BASE is configured.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  } catch (err) {
    if (err.name === 'TypeError' && !API_ORIGIN && import.meta.env.VITE_ENABLE_DEMO_FALLBACK === 'true') {
      return await handleLocalFallback(path, options);
    }
    throw err;
  }
}

/**
 * Offline Ed25519 Custody Code Verifier (FR-Q4 & Annex A)
 * Uses cached server public key (SPKI DER base64) in localStorage and Web Crypto API
 * so the donor's browser can verify signed pickup codes with ZERO network access.
 */
function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function base64UrlToJson(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '=');
  const str = atob(b64);
  return JSON.parse(str);
}

export async function cacheServerPublicKey() {
  const { publicKeyDerBase64 } = await apiFetch('/crypto/public-key');
  localStorage.setItem('resqfood_ed25519_pub_der', publicKeyDerBase64);
  return publicKeyDerBase64;
}

export async function verifyCustodyTokenOffline(custodyToken, { minValidVersion = 1 } = {}) {
  try {
    const pubDerB64 = localStorage.getItem('resqfood_ed25519_pub_der');
    if (!pubDerB64) {
      return { valid: false, reason: 'Server public key not cached yet. Connect once to cache key.' };
    }
    const obj = base64UrlToJson(custodyToken.trim());
    if (!obj || !obj.signature || !obj.allocationId || !obj.batchId || !obj.leaseExpiresAt) {
      return { valid: false, reason: 'Malformed custody token' };
    }

    const canonical = JSON.stringify({
      allocationId: obj.allocationId,
      batchId: obj.batchId,
      volunteerId: obj.volunteerId,
      qty: Number(obj.qty),
      version: Number(obj.version),
      leaseExpiresAt: obj.leaseExpiresAt
    });

    const pubKey = await crypto.subtle.importKey(
      'spki',
      base64ToUint8Array(pubDerB64),
      { name: 'Ed25519' },
      false,
      ['verify']
    );

    const sigValid = await crypto.subtle.verify(
      'Ed25519',
      pubKey,
      base64ToUint8Array(obj.signature),
      new TextEncoder().encode(canonical)
    );

    if (!sigValid) {
      return { valid: false, reason: 'Invalid Ed25519 signature (tampered or forged code)' };
    }
    if (Number(obj.version) < Number(minValidVersion)) {
      return { valid: false, reason: `Superseded code v${obj.version} (expected >= v${minValidVersion})` };
    }
    if (new Date(obj.leaseExpiresAt) <= new Date()) {
      return { valid: false, reason: 'Custody code lease has expired' };
    }

    return { valid: true, payload: obj };
  } catch (err) {
    return { valid: false, reason: `Offline verification failed: ${err.message}` };
  }
}
