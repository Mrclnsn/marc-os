import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { importState } from '@/components/hb/lib/import-state';
import { writeConfig } from '../bank/service';
import type { AppContext } from '../context';

const root = resolve(__dirname, '../../../..');
const dir = mkdtempSync(join(tmpdir(), 'import-status-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('importState', () => {
  const job = (o = {}) => ({ last_success: null, last_error: null, last_try: '2026-12-02T20:00:00+01:00', ...o });
  const asked = '2026-12-02T19:01:00.500Z';
  const at = Date.parse(asked);
  it('vergelijkt UTC met lokale tijd als tijdstip', () => {
    expect(importState(job(), asked, at + 10_000)).toBe('aangevraagd');
    expect(importState(job({ last_try: '2026-12-02T20:01:00+01:00', last_success: '2026-12-02' }), asked, at)).toBe('gelukt');
  });
  it('meldt lopen, geen reactie, mislukt en onbekend', () => {
    expect(importState(job({ running: true }), asked, at)).toBe('loopt');
    expect(importState(job(), asked, at + 121_000)).toBe('geen-reactie');
    expect(importState(job({ last_try: null }), asked, at)).toBe('aangevraagd');
    expect(importState(job({ last_error: 'x', last_success: '2026-12-02' }), null, at)).toBe('mislukt');
    expect(importState(job(), null, at)).toBe('nog-niet');
    expect(importState(null, null, at)).toBe('onbekend');
  });
});

describe('writeConfig', () => {
  it('maakt het bestand leesbaar voor de groep van de importer en niet voor anderen', () => {
    const ctx = { config: { IMPORTER_CONFIG_DIR: dir } } as unknown as AppContext;
    writeFileSync(join(dir, 'ing.json'), '{}', { mode: 0o600 });
    const old = process.umask(0o077);
    try {
      writeConfig(ctx, 'ing.json', { version: 3 } as never);
    } finally {
      process.umask(old);
    }
    expect(statSync(join(dir, 'ing.json')).mode & 0o777).toBe(0o640);
  });
});

describe('writeConfig met IMPORTER_GID', () => {
  // Een andere groep waar deze gebruiker in zit; zonder zo'n groep valt er niets te testen
  const gid = process.getgroups!().find((g) => g !== process.getgid!() && g > 0);
  it.skipIf(gid === undefined)('zet de groep van de importer, ook in een map met een andere groep', () => {
    const map = join(dir, 'zonder-setgid');
    mkdirSync(map);
    const ctx = { config: { IMPORTER_CONFIG_DIR: map, IMPORTER_GID: gid } } as unknown as AppContext;
    writeConfig(ctx, 'rabobank.json', { version: 3 } as never);
    expect(statSync(join(map, 'rabobank.json')).gid).toBe(gid);
    expect(statSync(join(map, 'rabobank.json')).mode & 0o777).toBe(0o640);
  });
});

describe('import_reason', () => {
  const reason = (log: string) => execFileSync('bash', ['-c', 'set -euo pipefail; source "$1"; import_reason 500 "$2"', '_', join(root, 'geld-ops/jobs/import-reason.sh'), log], { encoding: 'utf8' }).trim();
  it('geeft een leesbare reden zonder stacktrace', () => {
    expect(reason('[x] production.ERROR: file_get_contents(/import/ing.json): Failed to open stream: Permission denied {"exception":"geheim"}')).toBe('importer mag ing.json niet lezen (bestandsrechten)');
    expect(reason('[x] production.ERROR: Kapot {"exception":"geheim"}')).toBe('importer gaf een fout (HTTP 500): Kapot');
    expect(reason('')).toContain('HTTP 500');
  });
});

describe('gzip_dump_ok', () => {
  const ok = (buf: Buffer) => {
    const f = join(dir, 'dump.gz');
    writeFileSync(f, buf);
    return spawnSync('bash', ['-c', 'set -uo pipefail; source "$1"; gzip_dump_ok "$2" "MariaDB dump"', '_', join(root, 'scripts/backup-check.sh'), f]).status === 0;
  };
  const big = gzipSync('-- MariaDB dump\n' + randomBytes(2_000_000).toString('base64'));
  it('keurt een grote dump goed, en een afgekapte of verkeerde af', () => {
    expect(ok(big)).toBe(true);
    expect(ok(big.subarray(0, big.length / 2))).toBe(false);
    expect(ok(gzipSync('iets anders'))).toBe(false);
  });
});

describe.skipIf(spawnSync('jq', ['--version']).status !== 0)('scheduler', () => {
  it('meldt running tijdens de import en niet erna', () => {
    const state = join(dir, 'state');
    const jobs = join(dir, 'jobs');
    mkdirSync(jobs);
    writeFileSync(join(jobs, 'import.sh'), `cp "${state}/status.json" "${state}/tijdens.json"; echo reden; exit 1\n`);
    const r = spawnSync('bash', [join(root, 'geld-ops/scheduler.sh'), 'run', 'import'], { env: { ...process.env, STATE: state, JOBS: jobs } });
    expect(r.status).toBe(1);
    const read = (f: string) => JSON.parse(readFileSync(join(state, f), 'utf8')).import;
    expect(read('tijdens.json').running).toBe(true);
    expect(read('status.json')).toMatchObject({ running: false, last_error: expect.stringContaining('reden') });
  });
});
