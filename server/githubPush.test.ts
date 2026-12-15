import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyGithubPushReadiness } from '../scripts/verify-github-push.mjs';

function makeMinimalCleanRepo(tmpDir: string) {
  fs.writeFileSync(
    path.join(tmpDir, '.gitignore'),
    [
      'node_modules/',
      'dist/',
      '.data/',
      '.aistudio/',
      '.playwright-cli/',
      'public/assets/aistudio/',
      '.env*',
      '!.env.example',
      '*.db',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(tmpDir, 'package.json'),
    JSON.stringify({ name: 'test-repo', dependencies: { react: '^19.0.0' }, devDependencies: {} }),
  );
  fs.writeFileSync(
    path.join(tmpDir, 'package-lock.json'),
    JSON.stringify({
      name: 'test-repo',
      lockfileVersion: 3,
      packages: {
        '': { name: 'test-repo', dependencies: { react: '^19.0.0' }, devDependencies: {} },
        'node_modules/react': {
          version: '19.0.0',
          resolved: 'https://registry.npmjs.org/react/-/react-19.0.0.tgz',
        },
      },
    }),
  );
}

test('verifyGithubPushReadiness passes on current OMNISENT-AI workspace', () => {
  const report = verifyGithubPushReadiness({ rootDir: process.cwd() });
  assert.equal(report.ok, true, JSON.stringify(report.blockers));
  assert.ok(report.fileCount > 50);
  assert.ok(report.totalMiB < 20, `Expected <20 MiB clean repo, got ${report.totalMiB} MiB`);
});

test('verifyGithubPushReadiness blocks oversized files, secret leaks, conflict markers, and stale lockfiles', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnisent-gh-push-'));
  try {
    makeMinimalCleanRepo(tmpDir);
    assert.equal(verifyGithubPushReadiness({ rootDir: tmpDir }).ok, true);

    // 1. Oversized file (> 1024 bytes in test threshold)
    fs.writeFileSync(path.join(tmpDir, 'huge.bin'), Buffer.alloc(2048, 1));
    const sizeReport = verifyGithubPushReadiness({ rootDir: tmpDir, maxFileBytes: 1024 });
    assert.equal(sizeReport.ok, false);
    assert.ok(sizeReport.blockers.some((b) => b.id === 'OVERSIZED_FILE'));
    fs.unlinkSync(path.join(tmpDir, 'huge.bin'));

    // 2. GitHub PAT secret leak
    fs.mkdirSync(path.join(tmpDir, 'src'));
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'bad.ts'),
      `export const k = "ghp_${'a1b2c3d4e5f6'.repeat(3)}";\n`,
    );
    const secretReport = verifyGithubPushReadiness({ rootDir: tmpDir });
    assert.equal(secretReport.ok, false);
    assert.ok(secretReport.blockers.some((b) => b.id === 'POTENTIAL_SECRET_LEAK'));

    // 3. Conflict markers
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'bad.ts'),
      '<<<<<<< HEAD\nconst x = 1;\n=======\nconst x = 2;\n>>>>>>> main\n',
    );
    const conflictReport = verifyGithubPushReadiness({ rootDir: tmpDir });
    assert.equal(conflictReport.ok, false);
    assert.ok(conflictReport.blockers.some((b) => b.id === 'CONFLICT_MARKERS'));
    fs.rmSync(path.join(tmpDir, 'src'), { recursive: true, force: true });

    // 4. Lockfile missing resolved URL
    fs.writeFileSync(
      path.join(tmpDir, 'package-lock.json'),
      JSON.stringify({
        name: 'test-repo',
        lockfileVersion: 3,
        packages: {
          '': { name: 'test-repo', dependencies: { react: '^19.0.0' }, devDependencies: {} },
          'node_modules/react': { version: '19.0.0' },
        },
      }),
    );
    const lockReport = verifyGithubPushReadiness({ rootDir: tmpDir });
    assert.equal(lockReport.ok, false);
    assert.ok(lockReport.blockers.some((b) => b.id === 'LOCKFILE_MISSING_RESOLVED'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
