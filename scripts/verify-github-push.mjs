import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB safety cap (GitHub API & push friendly)
const DEFAULT_MAX_TOTAL_BYTES = 45 * 1024 * 1024; // 45 MiB total clean repo payload cap

const REQUIRED_GITIGNORE_TOKENS = [
  'node_modules/',
  'dist/',
  '.data/',
  '.aistudio/',
  '.playwright-cli/',
  'public/assets/aistudio/',
  '.env*',
  '!.env.example',
  '*.db',
];

const ALWAYS_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'dev-dist',
  'coverage',
  '.data',
  '.aistudio',
  '.playwright-cli',
  '.vercel',
  '.wrangler',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.toml',
  '.md',
  '.css',
  '.html',
  '.svg',
  '.sql',
  '.txt',
  '.example',
]);

const SECRET_PATTERNS = [
  { id: 'GOOGLE_API_KEY', regex: /AIza[0-9A-Za-z_-]{35}/ },
  { id: 'GITHUB_CLASSIC_PAT', regex: /ghp_[0-9A-Za-z]{36}/ },
  { id: 'GITHUB_FINE_PAT', regex: /github_pat_[0-9A-Za-z_]{20,}/ },
  { id: 'OPENAI_STYLE_KEY', regex: /sk-[A-Za-z0-9]{20,}/ },
  { id: 'SLACK_TOKEN', regex: /xox[baprs]-[0-9A-Za-z-]{10,}/ },
  { id: 'PRIVATE_KEY_BLOCK', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
];

const FORBIDDEN_UNIGNORED_FILE_RE =
  /(^|\/)(\.env(\.(?!example$)[^/]+)?|[^/]+\.(db|db-wal|db-shm|db-journal|sqlite|sqlite3|pem|key))$/i;

const INVALID_WIN_CHAR_RE = /[<>:"\\|?*]/;

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function isTextFile(relPosix) {
  const base = path.posix.basename(relPosix);
  if (base === '.gitignore' || base === '.gitattributes' || base === '.npmrc' || base === '.vercelignore') {
    return true;
  }
  const ext = path.posix.extname(relPosix).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

/**
 * Verifies that a workspace/repository is clean, lightweight, secret-free,
 * and completely ready for GitHub Push & GitHub Actions CI.
 * @param {{ rootDir?: string; maxFileBytes?: number; maxTotalBytes?: number }} [options]
 */
export function verifyGithubPushReadiness(options = {}) {
  const rootDir = path.resolve(options.rootDir ?? process.cwd());
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;

  /** @type {Array<{ id: string; file: string; description: string }>} */
  const blockers = [];

  // 1. Validate .gitignore coverage
  const gitignorePath = path.join(rootDir, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    blockers.push({
      id: 'MISSING_GITIGNORE',
      file: '.gitignore',
      description: '.gitignore file is missing',
    });
  } else {
    const gitignoreRaw = fs.readFileSync(gitignorePath, 'utf8');
    const lines = new Set(
      gitignoreRaw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#')),
    );
    for (const token of REQUIRED_GITIGNORE_TOKENS) {
      if (!lines.has(token)) {
        blockers.push({
          id: 'GITIGNORE_MISSING_RULE',
          file: '.gitignore',
          description: `.gitignore is missing required exclusion rule "${token}"`,
        });
      }
    }
  }

  // 2. Validate JSON configs & npm lockfile completeness
  for (const jsonRel of ['package.json', 'tsconfig.json', 'metadata.json', 'vercel.json']) {
    const abs = path.join(rootDir, jsonRel);
    if (!fs.existsSync(abs)) continue;
    try {
      JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch (err) {
      blockers.push({
        id: 'INVALID_JSON',
        file: jsonRel,
        description: `Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  const pkgPath = path.join(rootDir, 'package.json');
  const lockPath = path.join(rootDir, 'package-lock.json');
  if (fs.existsSync(pkgPath) && fs.existsSync(lockPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      const rootLock = lock.packages?.[''] || {};
      const depsMatch =
        JSON.stringify(pkg.dependencies ?? {}) === JSON.stringify(rootLock.dependencies ?? {});
      const devDepsMatch =
        JSON.stringify(pkg.devDependencies ?? {}) === JSON.stringify(rootLock.devDependencies ?? {});

      if (!depsMatch || !devDepsMatch) {
        blockers.push({
          id: 'LOCKFILE_OUT_OF_SYNC',
          file: 'package-lock.json',
          description: 'package-lock.json root dependencies do not match package.json (npm ci would fail)',
        });
      }

      const missingResolved = Object.entries(lock.packages ?? {}).filter(
        ([key, entry]) =>
          key !== '' &&
          entry &&
          typeof entry === 'object' &&
          !entry.resolved &&
          !entry.link &&
          !entry.inBundle,
      );
      if (missingResolved.length > 0) {
        blockers.push({
          id: 'LOCKFILE_MISSING_RESOLVED',
          file: 'package-lock.json',
          description: `${missingResolved.length} package-lock.json entries lack resolved tarball URLs for npm ci`,
        });
      }
    } catch (err) {
      blockers.push({
        id: 'INVALID_LOCKFILE_JSON',
        file: 'package-lock.json',
        description: `Unable to parse package-lock.json: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // 3. Walk pushable workspace files
  let totalBytes = 0;
  let fileCount = 0;

  const walk = (dirAbs) => {
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    for (const entry of entries) {
      const abs = path.join(dirAbs, entry.name);
      const rel = toPosix(path.relative(rootDir, abs));

      if (entry.isSymbolicLink()) {
        blockers.push({
          id: 'SYMLINK_IN_REPO',
          file: rel,
          description: 'Symlink detected in repository tree (breaks Windows/GitHub portability)',
        });
        continue;
      }

      if (entry.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(entry.name) || rel === 'public/assets/aistudio') {
          continue;
        }
        walk(abs);
        continue;
      }

      if (!entry.isFile()) continue;

      if (INVALID_WIN_CHAR_RE.test(entry.name)) {
        blockers.push({
          id: 'PORTABILITY_INVALID_FILENAME',
          file: rel,
          description: `Filename contains characters disallowed on Windows/GitHub checkouts: ${entry.name}`,
        });
      }

      if (FORBIDDEN_UNIGNORED_FILE_RE.test(rel)) {
        blockers.push({
          id: 'UNIGNORED_SECRET_OR_DB_FILE',
          file: rel,
          description: 'Secret/environment/database file must not be pushed to GitHub',
        });
      }

      const stat = fs.statSync(abs);
      fileCount += 1;
      totalBytes += stat.size;

      if (stat.size > maxFileBytes) {
        blockers.push({
          id: 'OVERSIZED_FILE',
          file: rel,
          description: `File size ${(stat.size / (1024 * 1024)).toFixed(2)} MiB exceeds GitHub push limit ${(maxFileBytes / (1024 * 1024)).toFixed(2)} MiB`,
        });
      }

      if (stat.size <= 1024 * 1024 && isTextFile(rel)) {
        const content = fs.readFileSync(abs, 'utf8');

        // Conflict markers check (requires paired <<<<<<< and >>>>>>> lines)
        if (/^<<<<<<< /m.test(content) && /^>>>>>>> /m.test(content)) {
          blockers.push({
            id: 'CONFLICT_MARKERS',
            file: rel,
            description: 'Unresolved Git merge conflict markers detected',
          });
        }

        // Secret leak check (skip verify-github-push.mjs self-definitions)
        if (rel !== 'scripts/verify-github-push.mjs') {
          for (const pat of SECRET_PATTERNS) {
            if (pat.regex.test(content)) {
              blockers.push({
                id: 'POTENTIAL_SECRET_LEAK',
                file: rel,
                description: `Potential secret pattern (${pat.id}) would trigger GitHub Push Protection`,
              });
              break;
            }
          }
        }
      }
    }
  };

  walk(rootDir);

  if (totalBytes > maxTotalBytes) {
    blockers.push({
      id: 'TOTAL_PAYLOAD_LIMIT',
      file: '.',
      description: `Total repository payload ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB exceeds ${(maxTotalBytes / (1024 * 1024)).toFixed(2)} MiB cap`,
    });
  }

  return {
    ok: blockers.length === 0,
    fileCount,
    totalBytes,
    totalMiB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    blockers,
    utc: new Date().toISOString(),
  };
}

const isDirectCli =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectCli) {
  const strict = process.argv.includes('--strict');
  const report = verifyGithubPushReadiness({ rootDir: process.cwd() });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    console.error(`[GITHUB PUSH GUARD] BLOCKED: ${report.blockers.length} push blocker(s) found.`);
    if (strict) process.exit(1);
  } else {
    console.log(
      `[GITHUB PUSH GUARD] PASS: ${report.fileCount} clean files (${report.totalMiB} MiB) ready for GitHub push & CI.`,
    );
  }
}
