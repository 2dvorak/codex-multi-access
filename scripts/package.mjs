#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ROOT, VERSION } from '../lib/common.mjs';

// An explicit file list prevents runtime data, local captures and dependencies
// from accidentally entering a release. Keep it in sync with package changes.
const members = [
  '.agents/plugins/marketplace.json', '.codex-plugin/plugin.json', 'package.json', 'package-lock.json', 'LICENSE', 'README.md', 'NOTICE.md',
  'lib/common.mjs', 'lib/dock.mjs', 'lib/dock-service.mjs', 'lib/rpc.mjs', 'lib/worker.mjs', 'lib/launcher.mjs',
  'scripts/multi-access.mjs', 'scripts/package.mjs', 'scripts/shared-session.mjs',
  'skills/multi-access/SKILL.md', 'skills/multi-access/agents/openai.yaml',
  'skills/multi-access/references/acceptance.md', 'skills/multi-access/references/compatibility.md',
  'test/common.test.mjs', 'test/dock-service.test.mjs', 'test/lifecycle.test.mjs', 'test/launcher.test.mjs', 'test/fixtures/fake-cli.mjs', 'test/fixtures/pty-run.py',
];
for (const name of members) {
  const s = fs.lstatSync(path.join(ROOT, name));
  if (!s.isFile() || s.isSymbolicLink()) throw new Error(`Release member must be a regular file: ${name}`);
}
const dist = path.join(ROOT, 'dist');
fs.mkdirSync(dist, { recursive: true });
if (!fs.lstatSync(dist).isDirectory() || fs.lstatSync(dist).isSymbolicLink()) throw new Error('Unsafe dist directory');
const filename = `codex-multi-access-${VERSION}-source.tar.gz`;
const artifact = path.join(dist, filename);
for (const target of [artifact, artifact + '.sha256']) {
  if (fs.existsSync(target) && (!fs.lstatSync(target).isFile() || fs.lstatSync(target).isSymbolicLink())) throw new Error('Unsafe release output');
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cma-package-'));
try {
  const archive = path.join(temp, filename);
  execFileSync('/usr/bin/tar', ['-czf', archive, '--format', 'ustar', '--uid', '0', '--gid', '0',
    '--numeric-owner', '--no-xattrs', '--no-acls', '--no-fflags', '--no-mac-metadata',
    '-C', ROOT, '-s', '|^|codex-multi-access/|', '--', ...members.sort()],
  { env: { ...process.env, COPYFILE_DISABLE: '1' }, stdio: 'pipe' });
  const checksum = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
  fs.copyFileSync(archive, artifact);
  fs.writeFileSync(artifact + '.sha256', `${checksum}  ${filename}\n`);
  console.log(JSON.stringify({ artifact, sha256: checksum, files: members.length,
    includesRuntimeState: false, includesDependencies: false }, null, 2));
} finally { fs.rmSync(temp, { recursive: true }); }
