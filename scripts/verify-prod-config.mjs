import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PLACEHOLDER_RULES = [
  {
    file: 'cloudflare/wrangler.toml',
    patterns: [
      { id: 'CF_PLACEHOLDER_APP_ORIGIN', regex: /your-omnisent-app\.vercel\.app/i, desc: 'Placeholder Cloudflare APP_ORIGIN URL' },
      { id: 'CF_PLACEHOLDER_D1_ID', regex: /REPLACE_WITH_D1_DATABASE_ID/i, desc: 'Placeholder Cloudflare D1 database_id' },
      { id: 'CF_PLACEHOLDER_KV_ID', regex: /REPLACE_WITH_KV_NAMESPACE_ID/i, desc: 'Placeholder Cloudflare KV namespace id' },
      { id: 'CF_PLACEHOLDER_GENERIC', regex: /(REPLACE_WITH_[A-Z0-9_]+|<your-[^>]+>)/i, desc: 'Generic template placeholder in Cloudflare config' },
    ],
  },
];

/**
 * @param {string} [rootDir]
 * @returns {{ ok: boolean; blockers: Array<{ id: string; file: string; description: string }> }}
 */
export function scanProductionPlaceholders(rootDir = process.cwd()) {
  const blockers = [];

  for (const rule of PLACEHOLDER_RULES) {
    const absPath = path.resolve(rootDir, rule.file);
    if (!fs.existsSync(absPath)) {
      blockers.push({
        id: `MISSING_${rule.file.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`,
        file: rule.file,
        description: `Required infrastructure config ${rule.file} is missing`,
      });
      continue;
    }
    const content = fs.readFileSync(absPath, 'utf8');
    for (const p of rule.patterns) {
      if (p.regex.test(content)) {
        blockers.push({ id: p.id, file: rule.file, description: p.desc });
      }
    }
  }

  return {
    ok: blockers.length === 0,
    blockers,
  };
}

/**
 * @param {string | undefined} raw
 * @returns {boolean}
 */
function isPlaceholderValue(raw) {
  if (!raw) return false;
  return /^(MY_GEMINI_API_KEY|MY_APP_URL|REPLACE_WITH_|changeme|example|placeholder)/i.test(raw.trim());
}

/**
 * Validates production configuration readiness without ever logging or returning secret values.
 * @param {{ rootDir?: string; env?: NodeJS.ProcessEnv; strict?: boolean }} [options]
 */
export function verifyProductionConfiguration(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const env = options.env ?? process.env;
  const strict = Boolean(options.strict);

  const placeholderScan = scanProductionPlaceholders(rootDir);
  const blockers = [...placeholderScan.blockers];

  const pgUrl = (env.DATABASE_URL || env.POSTGRES_URL || '').trim();
  const upstashUrl = (env.UPSTASH_REDIS_REST_URL || '').trim();
  const upstashToken = (env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  const cronSecret = (env.CRON_SECRET || '').trim();
  const vapidPub = (env.VAPID_PUBLIC_KEY || '').trim();
  const vapidPriv = (env.VAPID_PRIVATE_KEY || '').trim();
  const vaultKey = (env.VAULT_ENCRYPTION_KEY || '').trim();
  const adminToken = (env.OMNISENT_ADMIN_TOKEN || '').trim();
  const allowedOrigin = (env.ALLOWED_ORIGIN || '').trim();
  const allowUnauthDev = (env.ALLOW_UNAUTH_DEV || '').trim();

  /** @type {Array<{ key: string; required: boolean; status: 'SET' | 'MISSING' | 'PLACEHOLDER' | 'INVALID'; reason?: string }>} */
  const envChecks = [];

  const recordCheck = (key, required, valid, raw, invalidReason) => {
    const trimmed = (raw || '').trim();
    if (!trimmed) {
      envChecks.push({ key, required, status: 'MISSING', reason: `${key} is not set` });
      return;
    }
    if (isPlaceholderValue(trimmed)) {
      envChecks.push({ key, required, status: 'PLACEHOLDER', reason: `${key} contains template placeholder` });
      return;
    }
    if (!valid) {
      envChecks.push({ key, required, status: 'INVALID', reason: invalidReason });
      return;
    }
    envChecks.push({ key, required, status: 'SET' });
  };

  recordCheck(
    'DATABASE_URL',
    true,
    pgUrl.startsWith('postgres://') || pgUrl.startsWith('postgresql://'),
    pgUrl,
    'Must start with postgres:// or postgresql://',
  );
  recordCheck(
    'UPSTASH_REDIS_REST_URL',
    true,
    upstashUrl.startsWith('https://'),
    upstashUrl,
    'Must be a valid https:// Upstash REST endpoint',
  );
  recordCheck(
    'UPSTASH_REDIS_REST_TOKEN',
    true,
    upstashToken.length >= 16,
    upstashToken,
    'Must be >= 16 characters',
  );
  recordCheck(
    'CRON_SECRET',
    true,
    cronSecret.length >= 16,
    cronSecret,
    'Must be >= 16 characters',
  );
  recordCheck(
    'VAPID_PUBLIC_KEY',
    true,
    vapidPub.length >= 40,
    vapidPub,
    'Must be a valid uncompressed P-256 base64url VAPID public key',
  );
  recordCheck(
    'VAPID_PRIVATE_KEY',
    true,
    vapidPriv.length >= 32,
    vapidPriv,
    'Must be a valid base64url or PEM VAPID private key',
  );
  recordCheck(
    'VAULT_ENCRYPTION_KEY',
    true,
    vaultKey.length >= 16,
    vaultKey,
    'Must be >= 16 characters',
  );
  recordCheck(
    'OMNISENT_ADMIN_TOKEN',
    true,
    adminToken.length >= 16,
    adminToken,
    'Must be >= 16 characters',
  );
  recordCheck(
    'ALLOWED_ORIGIN',
    true,
    allowedOrigin.split(',').some((o) => o.trim().startsWith('https://')),
    allowedOrigin,
    'Must include at least one https:// production origin',
  );

  const allowUnauthOk = allowUnauthDev !== '1';
  envChecks.push({
    key: 'ALLOW_UNAUTH_DEV',
    required: true,
    status: allowUnauthOk ? 'SET' : 'INVALID',
    reason: allowUnauthOk ? 'Disabled as required for production' : 'ALLOW_UNAUTH_DEV=1 is forbidden in production',
  });

  // Optional / safety-default checks
  const geminiKey = (env.GEMINI_API_KEY || '').trim();
  recordCheck('GEMINI_API_KEY', false, geminiKey.length >= 16, geminiKey, 'Optional unless Gemini synthesis is enabled');

  const liveFlag = (env.OMNISENT_LIVE_EXECUTION_ENABLED || 'false').trim().toLowerCase();
  envChecks.push({
    key: 'OMNISENT_LIVE_EXECUTION_ENABLED',
    required: false,
    status: liveFlag === 'false' || liveFlag === '' ? 'SET' : 'INVALID',
    reason: liveFlag === 'true' ? 'Live execution enabled; verify 2-step arm gate and custody sign-off' : 'Safe PAPER default',
  });

  // Check vercel.json presence
  const vercelPath = path.resolve(rootDir, 'vercel.json');
  if (!fs.existsSync(vercelPath)) {
    blockers.push({
      id: 'MISSING_VERCEL_JSON',
      file: 'vercel.json',
      description: 'vercel.json deployment routing manifest is missing',
    });
  }

  for (const c of envChecks) {
    if (c.required && c.status !== 'SET') {
      blockers.push({
        id: `ENV_${c.key}_${c.status}`,
        file: 'process.env',
        description: c.reason || `${c.key} is ${c.status}`,
      });
    }
  }

  return {
    ok: blockers.length === 0,
    mode: strict ? 'STRICT' : 'REPORT',
    placeholdersOk: placeholderScan.ok,
    placeholderBlockers: placeholderScan.blockers,
    envChecks,
    blockers,
    utc: new Date().toISOString(),
  };
}

const isDirectCli =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectCli) {
  const strict = process.argv.includes('--strict');
  const report = verifyProductionConfiguration({ rootDir: process.cwd(), env: process.env, strict });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    console.error(`[PROD CONFIG CHECK] BLOCKED: ${report.blockers.length} production configuration blocker(s) found.`);
    if (strict) {
      process.exit(1);
    }
  } else {
    console.log('[PROD CONFIG CHECK] PASS: All production config and secret bindings validated.');
  }
}

