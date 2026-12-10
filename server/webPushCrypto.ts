import crypto from 'node:crypto';
import { getAppStateJson, setAppStateJson } from './db.ts';
import type { WebPushSubscriptionRecord } from '../src/engine/types.ts';

const VAPID_KEYS_STORAGE_KEY = 'vapid_keys_v1';

export interface VapidKeyBundle {
  publicKey: string; // Base64URL uncompressed 65-byte P-256 point
  privateKeyPem: string;
  subject: string;
  source: 'ENV' | 'PERSISTED_LOCAL';
}

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function derEcdsaToJoseP256(derSig: Buffer): Buffer {
  // Parse ASN.1 DER SEQUENCE { INTEGER r, INTEGER s } -> raw 64-byte (r || s)
  if (derSig.length < 8 || derSig[0] !== 0x30) {
    throw new Error('Invalid ECDSA DER signature');
  }
  let offset = 2;
  if ((derSig[1] & 0x80) !== 0) {
    offset = 2 + (derSig[1] & 0x7f);
  }
  if (derSig[offset] !== 0x02) throw new Error('Invalid ECDSA DER integer r');
  const rLen = derSig[offset + 1];
  const rBytes = derSig.subarray(offset + 2, offset + 2 + rLen);
  offset = offset + 2 + rLen;
  if (derSig[offset] !== 0x02) throw new Error('Invalid ECDSA DER integer s');
  const sLen = derSig[offset + 1];
  const sBytes = derSig.subarray(offset + 2, offset + 2 + sLen);

  const out = Buffer.alloc(64, 0);
  const rTrim = rBytes.length > 32 ? rBytes.subarray(rBytes.length - 32) : rBytes;
  const sTrim = sBytes.length > 32 ? sBytes.subarray(sBytes.length - 32) : sBytes;
  rTrim.copy(out, 32 - rTrim.length);
  sTrim.copy(out, 64 - sTrim.length);
  return out;
}

export function generateVapidKeyPair(): { publicKey: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const xBuf = fromBase64Url(jwk.x);
  const yBuf = fromBase64Url(jwk.y);
  const rawUncompressed = Buffer.concat([Buffer.from([0x04]), xBuf, yBuf]);
  const privateKeyPem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  return {
    publicKey: toBase64Url(rawUncompressed),
    privateKeyPem,
  };
}

function rawBase64UrlPrivateToPem(rawPrivBase64Url: string, rawPubBase64Url: string): string {
  const pubBytes = fromBase64Url(rawPubBase64Url);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY must be an uncompressed 65-byte P-256 base64url point');
  }
  const d = rawPrivBase64Url;
  const x = toBase64Url(pubBytes.subarray(1, 33));
  const y = toBase64Url(pubBytes.subarray(33, 65));
  const keyObj = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x, y, d },
    format: 'jwk',
  });
  return keyObj.export({ format: 'pem', type: 'pkcs8' }).toString();
}

export interface VapidKeyState {
  available: boolean;
  bundle: VapidKeyBundle | null;
  source: 'ENV' | 'PERSISTED_LOCAL' | 'UNCONFIGURED_BLOCKED';
  error?: string;
}

export function isStrictServerlessProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    Boolean(
      env.VERCEL === '1' ||
      env.VERCEL_ENV === 'production' ||
      env.NODE_ENV === 'production',
    ) && env.ALLOW_UNAUTH_DEV !== '1'
  );
}

export function getVapidKeyState(): VapidKeyState {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subjectRaw = process.env.VAPID_SUBJECT?.trim() || 'mailto:ops@omnisent.ai';
  const subject =
    subjectRaw.startsWith('mailto:') || subjectRaw.startsWith('https://')
      ? subjectRaw
      : `mailto:${subjectRaw}`;

  if (envPub && envPriv) {
    try {
      const privateKeyPem = envPriv.includes('BEGIN PRIVATE KEY')
        ? envPriv
        : rawBase64UrlPrivateToPem(envPriv, envPub);
      return {
        available: true,
        source: 'ENV',
        bundle: {
          publicKey: envPub,
          privateKeyPem,
          subject,
          source: 'ENV',
        },
      };
    } catch {
      if (isStrictServerlessProduction()) {
        return {
          available: false,
          source: 'UNCONFIGURED_BLOCKED',
          bundle: null,
          error: 'PUSH_VAPID_NOT_CONFIGURED: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY env key format is invalid in strict production.',
        };
      }
      // Fall back to persisted keys in local dev/test if env format is invalid
    }
  }

  if (isStrictServerlessProduction()) {
    return {
      available: false,
      source: 'UNCONFIGURED_BLOCKED',
      bundle: null,
      error: 'PUSH_VAPID_NOT_CONFIGURED: Persistent VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY environment variables are required in production.',
    };
  }

  const stored = getAppStateJson<{ publicKey?: string; privateKeyPem?: string }>(
    VAPID_KEYS_STORAGE_KEY,
    {},
  );
  if (stored.publicKey && stored.privateKeyPem) {
    return {
      available: true,
      source: 'PERSISTED_LOCAL',
      bundle: {
        publicKey: stored.publicKey,
        privateKeyPem: stored.privateKeyPem,
        subject,
        source: 'PERSISTED_LOCAL',
      },
    };
  }

  const generated = generateVapidKeyPair();
  setAppStateJson(VAPID_KEYS_STORAGE_KEY, generated, true);
  return {
    available: true,
    source: 'PERSISTED_LOCAL',
    bundle: {
      publicKey: generated.publicKey,
      privateKeyPem: generated.privateKeyPem,
      subject,
      source: 'PERSISTED_LOCAL',
    },
  };
}

export function getOrCreateVapidKeys(): VapidKeyBundle {
  const state = getVapidKeyState();
  if (!state.available || !state.bundle) {
    throw new Error(state.error || 'PUSH_VAPID_NOT_CONFIGURED');
  }
  return state.bundle;
}

export function buildVapidAuthorizationHeader(params: {
  endpoint: string;
  vapid: VapidKeyBundle;
  ttlSec?: number;
}): { authorization: string; cryptoKey: string } {
  const parsed = new URL(params.endpoint);
  const audience = `${parsed.protocol}//${parsed.host}`;
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(86400, params.ttlSec ?? 43200));

  const headerB64 = toBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = toBase64Url(
    Buffer.from(JSON.stringify({ aud: audience, exp, sub: params.vapid.subject })),
  );
  const unsigned = `${headerB64}.${payloadB64}`;

  const signer = crypto.createSign('SHA256');
  signer.update(unsigned);
  signer.end();
  const derSig = signer.sign(params.vapid.privateKeyPem);
  const joseSig = derEcdsaToJoseP256(derSig);
  const jwt = `${unsigned}.${toBase64Url(joseSig)}`;

  return {
    authorization: `vapid t=${jwt}, k=${params.vapid.publicKey}`,
    cryptoKey: `p256ecdsa=${params.vapid.publicKey}`,
  };
}

function hkdfSha256(salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length));
}

export function encryptWebPushPayload(params: {
  payloadJson: string;
  p256dhBase64Url: string;
  authBase64Url: string;
}): Buffer {
  const uaPublicBytes = fromBase64Url(params.p256dhBase64Url);
  const authSecret = fromBase64Url(params.authBase64Url);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid subscription p256dh public key');
  }
  if (authSecret.length < 16) {
    throw new Error('Invalid subscription auth secret');
  }

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublicBytes = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublicBytes);

  const salt = crypto.randomBytes(16);

  // RFC 8291 key schedule: WebPush: info || 0x00
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\x00', 'utf8'),
    uaPublicBytes,
    asPublicBytes,
  ]);
  const ikm = hkdfSha256(authSecret, sharedSecret, keyInfo, 32);

  // RFC 8188 aes128gcm content encryption key and nonce
  const cek = hkdfSha256(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\x00', 'utf8'), 16);
  const nonce = hkdfSha256(salt, ikm, Buffer.from('Content-Encoding: nonce\x00', 'utf8'), 12);

  const plaintext = Buffer.from(params.payloadJson, 'utf8');
  const padded = Buffer.concat([plaintext, Buffer.from([0x02])]); // final record delimiter 0x02

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Record header: salt(16) || rs(4 uint32be=4096) || idlen(1=65) || keyid(65)
  const header = Buffer.alloc(16 + 4 + 1 + 65);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublicBytes.length;
  asPublicBytes.copy(header, 21);

  return Buffer.concat([header, ciphertext, authTag]);
}

export async function sendEncryptedWebPush(
  subscription: Pick<WebPushSubscriptionRecord, 'endpoint' | 'p256dh' | 'authSecret'>,
  payload: {
    title: string;
    body: string;
    tag?: string;
    url?: string;
    priority?: 'CRITICAL' | 'HIGH' | 'INFO';
  },
  vapid: VapidKeyBundle = getOrCreateVapidKeys(),
): Promise<{
  ok: boolean;
  httpStatus: number | null;
  gone: boolean;
  error?: string;
}> {
  try {
    const encryptedBody = encryptWebPushPayload({
      payloadJson: JSON.stringify({
        title: payload.title.slice(0, 120),
        body: payload.body.slice(0, 500),
        tag: payload.tag ?? 'omnisent-alert',
        url: payload.url ?? '/?tab=command',
        priority: payload.priority ?? 'INFO',
        ts: Date.now(),
      }),
      p256dhBase64Url: subscription.p256dh,
      authBase64Url: subscription.authSecret,
    });

    const { authorization } = buildVapidAuthorizationHeader({
      endpoint: subscription.endpoint,
      vapid,
      ttlSec: 12 * 3600,
    });

    const resp = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        TTL: '21600',
        Urgency: payload.priority === 'CRITICAL' ? 'high' : 'normal',
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        Authorization: authorization,
      },
      body: new Uint8Array(encryptedBody),
      signal: AbortSignal.timeout(5000),
    });

    const gone = resp.status === 404 || resp.status === 410;
    return {
      ok: resp.ok || resp.status === 201,
      httpStatus: resp.status,
      gone,
      error: resp.ok ? undefined : `Push service HTTP ${resp.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      gone: false,
      error: err instanceof Error ? err.message.slice(0, 160) : 'Web Push delivery error',
    };
  }
}
