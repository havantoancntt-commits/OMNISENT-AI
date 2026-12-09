import fs from 'node:fs';
import path from 'node:path';

const PLACEHOLDER_RULES = [
  {
    file: 'cloudflare/wrangler.toml',
    patterns: [
      { id: 'CF_PLACEHOLDER_APP_ORIGIN', regex: /your-omnisent-app\.vercel\.app/i, desc: 'Placeholder Cloudflare APP_ORIGIN URL' },
      { id: 'CF_PLACEHOLDER_D1_ID', regex: /REPLACE_WITH_D1_DATABASE_ID/i, desc: 'Placeholder Cloudflare D1 database_id' },
      { id: 'CF_PLACEHOLDER_KV_ID', regex: /REPLACE_WITH_KV_NAMESPACE_ID/i, desc: 'Placeholder Cloudflare KV namespace id' },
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const strict = process.argv.includes('--strict');
  const report = scanProductionPlaceholders(process.cwd());
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    console.error(`[PROD CONFIG CHECK] BLOCKED: ${report.blockers.length} placeholder configuration blocker(s) found.`);
    if (strict) {
      process.exit(1);
    }
  } else {
    console.log('[PROD CONFIG CHECK] PASS: Zero placeholder identifiers in production configs.');
  }
}
