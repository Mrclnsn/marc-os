import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'update-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('gaat na het ophalen van nieuwe code verder met de nieuwe versie van update.sh', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
  const bron = join(dir, 'bron');
  const server = join(dir, 'server');
  mkdirSync(join(bron, 'scripts'), { recursive: true });
  const script = readFileSync(resolve(__dirname, '../../../../scripts/update.sh'), 'utf8').replace('DIR=/opt/marc-os', `DIR=${server}`);
  writeFileSync(join(bron, 'scripts/update.sh'), script);
  git(bron, 'init', '-q');
  git(bron, 'add', '.');
  git(bron, 'commit', '-qm', 'oud');
  const oud = git(bron, 'rev-parse', '--short', 'HEAD');
  git(dir, 'clone', '-q', bron, server);
  writeFileSync(join(bron, 'scripts/update.sh'), '#!/usr/bin/env bash\necho "NIEUW vanaf $MARC_OS_UPDATE_BEFORE"\n');
  git(bron, 'commit', '-qam', 'nieuw');
  const r = spawnSync('bash', [join(server, 'scripts/update.sh')], { encoding: 'utf8' });
  expect(r.status).toBe(0);
  expect(r.stdout).toContain(`NIEUW vanaf ${oud}`);
});
