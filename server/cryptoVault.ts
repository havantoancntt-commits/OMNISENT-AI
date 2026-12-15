import crypto from 'node:crypto';

// Ephemeral key is cached per dev/preview process only when non-production or explicitly opted in.
let ephemeralRuntimeKey: string | null = null;

interface VaultKeyCandidate {
  kid: string;
  derivedKey: Buffer;
}

export function isPersistentVaultKeyConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.VAULT_ENCRYPTION_KEY && env.VAULT_ENCRYPTION_KEY.trim().length >= 16);
}

export function isStrictProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.NODE_ENV === 'production' ||
    env.VERCEL_ENV === 'production' ||
    env.OMNISENT_STRICT_VAULT === '1'
  );
}

function deriveVaultKeyCandidate(keyMaterial: string): VaultKeyCandidate {
  const kid = crypto.createHash('sha256').update(keyMaterial, 'utf8').digest('hex').slice(0, 16);
  const derivedKey = crypto.scryptSync(keyMaterial, 'omnisent-vault-salt-v1', 32);
  return { kid, derivedKey };
}

function getActiveVaultKeyCandidate(env: NodeJS.ProcessEnv = process.env): VaultKeyCandidate {
  if (isPersistentVaultKeyConfigured(env)) {
    return deriveVaultKeyCandidate(env.VAULT_ENCRYPTION_KEY!.trim());
  }

  if (isStrictProductionRuntime(env) && env.ALLOW_EPHEMERAL_VAULT_KEY !== '1') {
    throw new Error(
      'Cấu hình bảo mật Production thiếu VAULT_ENCRYPTION_KEY (>= 16 ký tự). Không cho phép dùng khóa tạm thời cho Security Vault.',
    );
  }

  if (!ephemeralRuntimeKey) {
    ephemeralRuntimeKey = crypto.randomBytes(32).toString('hex');
  }
  return deriveVaultKeyCandidate(ephemeralRuntimeKey);
}

function getAllDecryptionKeyCandidates(env: NodeJS.ProcessEnv = process.env): VaultKeyCandidate[] {
  const active = getActiveVaultKeyCandidate(env);
  const candidates: VaultKeyCandidate[] = [active];
  const seen = new Set<string>([active.kid]);

  const previousRaw = [env.VAULT_ENCRYPTION_KEY_PREVIOUS, env.VAULT_ENCRYPTION_KEYS]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .flatMap((v) => v.split(',').map((s) => s.trim()))
    .filter((s) => s.length >= 16);

  for (const prevSecret of previousRaw) {
    const candidate = deriveVaultKeyCandidate(prevSecret);
    if (!seen.has(candidate.kid)) {
      seen.add(candidate.kid);
      candidates.push(candidate);
    }
  }
  return candidates;
}

export function getActiveVaultKeyId(env: NodeJS.ProcessEnv = process.env): string {
  return getActiveVaultKeyCandidate(env).kid;
}

export interface DecryptedSecretPayload {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

export function encryptSecretPayload(
  payload: DecryptedSecretPayload,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const { kid, derivedKey } = getActiveVaultKeyCandidate(env);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  const plaintext = JSON.stringify({
    apiKey: payload.apiKey,
    apiSecret: payload.apiSecret,
    ...(payload.passphrase ? { passphrase: payload.passphrase } : {}),
  });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 2,
    kid,
    iv: iv.toString('hex'),
    tag: authTag.toString('hex'),
    data: encrypted.toString('hex'),
  });
}

export function decryptSecretPayload(
  encryptedJson: string,
  env: NodeJS.ProcessEnv = process.env,
): DecryptedSecretPayload {
  const candidates = getAllDecryptionKeyCandidates(env);
  let parsed: unknown;
  try {
    parsed = JSON.parse(encryptedJson);
  } catch {
    throw new Error('Vault payload không phải JSON hợp lệ.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Vault payload có cấu trúc không hợp lệ.');
  }

  const envelope = parsed as { v?: unknown; kid?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
  if (
    (envelope.v !== 1 && envelope.v !== 2) ||
    typeof envelope.iv !== 'string' ||
    typeof envelope.tag !== 'string' ||
    typeof envelope.data !== 'string' ||
    !/^[0-9a-f]+$/i.test(envelope.iv) ||
    !/^[0-9a-f]+$/i.test(envelope.tag) ||
    !/^[0-9a-f]*$/i.test(envelope.data)
  ) {
    throw new Error('Vault envelope thiếu trường mã hóa hoặc sai định dạng.');
  }

  const iv = Buffer.from(envelope.iv, 'hex');
  const tag = Buffer.from(envelope.tag, 'hex');
  const data = Buffer.from(envelope.data, 'hex');

  if (iv.length !== 12 || tag.length !== 16 || data.length === 0) {
    throw new Error('Vault envelope có kích thước IV/AuthTag không hợp lệ.');
  }

  // Prioritize matching key fingerprint (`kid`) when present, then fall back cleanly
  const orderedCandidates =
    typeof envelope.kid === 'string' && envelope.kid
      ? [
          ...candidates.filter((c) => c.kid === envelope.kid),
          ...candidates.filter((c) => c.kid !== envelope.kid),
        ]
      : candidates;

  let plaintext: string | null = null;
  for (const candidate of orderedCandidates) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', candidate.derivedKey, iv);
      decipher.setAuthTag(tag);
      plaintext = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      break;
    } catch {
      // Try next fallback key candidate
    }
  }

  if (plaintext === null) {
    throw new Error('Giải mã Vault thất bại hoặc dữ liệu đã bị thay đổi.');
  }

  const payload = JSON.parse(plaintext) as Partial<DecryptedSecretPayload>;
  if (typeof payload.apiKey !== 'string' || typeof payload.apiSecret !== 'string') {
    throw new Error('Dữ liệu giải mã thiếu apiKey hoặc apiSecret.');
  }

  return {
    apiKey: payload.apiKey,
    apiSecret: payload.apiSecret,
    passphrase:
      typeof payload.passphrase === 'string' && payload.passphrase.length > 0
        ? payload.passphrase
        : undefined,
  };
}

export function rotateEncryptedSecretPayload(
  encryptedJson: string,
  env: NodeJS.ProcessEnv = process.env,
): { rotated: boolean; encryptedJson: string; fromKid: string | null; toKid: string } {
  const active = getActiveVaultKeyCandidate(env);
  let parsed: { v?: unknown; kid?: unknown } = {};
  try {
    parsed = JSON.parse(encryptedJson) as { v?: unknown; kid?: unknown };
  } catch {
    throw new Error('Vault payload không phải JSON hợp lệ.');
  }
  const fromKid = typeof parsed.kid === 'string' ? parsed.kid : null;
  if (parsed.v === 2 && fromKid === active.kid) {
    // Still verify integrity under active key before reporting already-current
    decryptSecretPayload(encryptedJson, env);
    return {
      rotated: false,
      encryptedJson,
      fromKid,
      toKid: active.kid,
    };
  }
  const decrypted = decryptSecretPayload(encryptedJson, env);
  const reEncrypted = encryptSecretPayload(decrypted, env);
  return {
    rotated: true,
    encryptedJson: reEncrypted,
    fromKid,
    toKid: active.kid,
  };
}

export function maskApiKey(apiKey: string): string {
  const clean = apiKey.trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}
