import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, it } from 'vitest';

const root = resolve(__dirname, '../../../..');
const dir = mkdtempSync(join(tmpdir(), 'geld-rechten-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('schermt importbestanden en sleutels af en laat de rest leesbaar', () => {
  const data = join(dir, 'geld');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  // docker voert het containerscript hier lokaal uit; chown vraagt root en wordt alleen genoteerd
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\nwhile [ "$1" != sh ]; do shift; done\nexec "$@"\n');
  writeFileSync(join(bin, 'chown'), `#!/bin/sh\necho "$@" >> "${dir}/chown.log"\n`);
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'chown'), 0o755);
  for (const [d, f] of [['importer', 'ing.json'], ['secrets', 'enablebanking.pem'], ['ops', 'status.json'], ['requests', 'import']]) {
    mkdirSync(join(data, d), { recursive: true });
    writeFileSync(join(data, d, f), 'x', { mode: 0o600 });
  }
  const r = spawnSync('bash', [join(root, 'scripts/geld-rechten.sh')], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GELD_DATA_DIR: data }, encoding: 'utf8' });
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
  const mode = (p: string) => statSync(join(data, p)).mode & 0o777;
  for (const f of ['importer/ing.json', 'secrets/enablebanking.pem']) expect(mode(f)).toBe(0o640);
  for (const d of ['importer', 'secrets']) expect(mode(d)).toBe(0o750);
  expect(mode('ops/status.json') & 0o044).toBe(0o044);
  expect(readFileSync(join(dir, 'chown.log'), 'utf8')).toContain(`-R app:33 ${data}/secrets`);
});
