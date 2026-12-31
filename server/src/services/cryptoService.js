import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KEY_DIR = path.resolve(__dirname, '../../data/keys');
const PRIV_PATH = path.join(KEY_DIR, 'custody_ed25519_priv.pem');
const PUB_PATH = path.join(KEY_DIR, 'custody_ed25519_pub.pem');

let cachedKeys = null;

export function getCustodyKeys() {
  if (cachedKeys) return cachedKeys;

  if (process.env.RESQFOOD_TEST_EPHEMERAL_KEYS === '1') {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    cachedKeys = {
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
      publicKeyDerBase64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    };
    return cachedKeys;
  }

  fs.mkdirSync(KEY_DIR, { recursive: true });
  if (fs.existsSync(PRIV_PATH) && fs.existsSync(PUB_PATH)) {
    const privateKeyPem = fs.readFileSync(PRIV_PATH, 'utf8');
    const publicKeyPem = fs.readFileSync(PUB_PATH, 'utf8');
    const pubObj = crypto.createPublicKey(publicKeyPem);
    cachedKeys = {
      privateKeyPem,
      publicKeyPem,
      publicKeyDerBase64: pubObj.export({ type: 'spki', format: 'der' }).toString('base64')
    };
    return cachedKeys;
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(PRIV_PATH, privateKeyPem, 'utf8');
  fs.writeFileSync(PUB_PATH, publicKeyPem, 'utf8');
  cachedKeys = {
    privateKeyPem,
    publicKeyPem,
    publicKeyDerBase64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  };
  return cachedKeys;
}

/**
 * Canonical JSON serialization for deterministic signing & offline verification.
 */
export function canonicalPayload(payload) {
  const ordered = {
    allocationId: payload.allocationId,
    batchId: payload.batchId,
    volunteerId: payload.volunteerId,
    qty: Number(payload.qty),
    version: Number(payload.version),
    leaseExpiresAt: payload.leaseExpiresAt
  };
  return JSON.stringify(ordered);
}

export function signCustodyCode(payload) {
  const { privateKeyPem } = getCustodyKeys();
  const data = Buffer.from(canonicalPayload(payload), 'utf8');
  const signature = crypto.sign(null, data, privateKeyPem).toString('base64');
  const tokenObj = {
    ...JSON.parse(data.toString('utf8')),
    signature
  };
  const custodyToken = Buffer.from(JSON.stringify(tokenObj), 'utf8').toString('base64url');
  return { custodyToken, signature, payload: tokenObj };
}

export function verifyCustodyCode(custodyTokenOrObj, { now = new Date(), minValidVersion = 1 } = {}) {
  try {
    const obj = typeof custodyTokenOrObj === 'string'
      ? JSON.parse(Buffer.from(custodyTokenOrObj, 'base64url').toString('utf8'))
      : custodyTokenOrObj;

    if (!obj || !obj.signature || !obj.allocationId || !obj.batchId || !obj.leaseExpiresAt) {
      return { valid: false, reason: 'Malformed custody code' };
    }

    const { publicKeyPem } = getCustodyKeys();
    const data = Buffer.from(canonicalPayload(obj), 'utf8');
    const sigBuf = Buffer.from(obj.signature, 'base64');
    const sigValid = crypto.verify(null, data, publicKeyPem, sigBuf);

    if (!sigValid) {
      return { valid: false, reason: 'Invalid cryptographic signature (code tampered or forged)' };
    }

    if (Number(obj.version) < Number(minValidVersion)) {
      return { valid: false, reason: `Superseded code version v${obj.version} (current v${minValidVersion})` };
    }

    const expiresAt = new Date(obj.leaseExpiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      return { valid: false, reason: 'Custody code lease has expired' };
    }

    return { valid: true, payload: obj };
  } catch (err) {
    return { valid: false, reason: `Custody code parse error: ${err.message}` };
  }
}
