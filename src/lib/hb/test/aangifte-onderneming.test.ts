import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { splitPrive } from '../ib/aangifte-onderneming';
import { balanceLedgers, priveLedgers } from '../ib/moneybird';
import { harness } from './harness';
import { emptyState } from './mock-firefly';

type Field = { key: string; euro: number; sources: { name: string; how: string }[] };
type Section = { key: string; fields: Field[]; totaal: number };
type BField = { key: string; begin: number; end: number };

describe('Belastingdienst fields for the ondernemer', () => {
  const mb = Fastify({ logger: false });
  let h: Awaited<ReturnType<typeof harness>>;
  let glPeriods: string[] = [];
  beforeAll(async () => {
    mb.get('/administrations.json', async () => [{ id: '123', name: 'MLC' }]);
    const rgs = (code: string) => ({ taxonomy_version: '3.5', code, name: code, name_english: code, reference: '1' });
    mb.get('/123/ledger_accounts.json', async () => [
      { id: '1', name: 'Omzet advies', account_type: 'revenue', taxonomy_item: rgs('WOmzNooNdo') },
      { id: '2', name: 'Softwarekosten', account_type: 'expenses', taxonomy_item: rgs('WBedAlkOal') },
      { id: '3', name: 'Brandstof', account_type: 'expenses', taxonomy_item: null },
      { id: '4', name: 'Afschrijving inventaris', account_type: 'expenses', taxonomy_item: rgs('WAfsAmvObe') },
      { id: '5', name: 'Rente en bankkosten', account_type: 'other_income_expenses', taxonomy_item: null },
      { id: '6', name: 'Inhuur freelancers', account_type: 'direct_costs', taxonomy_item: rgs('WKprKuwKuw') },
      { id: '10', name: 'Inventaris', account_type: 'non_current_assets', taxonomy_item: rgs('BMvaObeObe') },
      { id: '11', name: 'Zakelijke rekening', account_type: 'current_assets', taxonomy_item: rgs('BLimBanRba') },
      { id: '12', name: 'Debiteuren', account_type: 'current_assets', taxonomy_item: null },
      { id: '13', name: 'Eigen vermogen', account_type: 'equity', taxonomy_item: rgs('BEivOkaOka') },
      { id: '14', name: 'Privé', account_type: 'equity', taxonomy_item: null },
      { id: '15', name: 'Te betalen btw', account_type: 'current_liabilities', taxonomy_item: rgs('BSchBtw') },
    ]);
    // General ledger for the general "Privé" account, one month per request: 45.500 out and 500 back in
    // one month, 3.000 put in another (ledger 11 is not privé and is ignored).
    const glMonths: string[] = [];
    mb.get('/123/reports/general_ledger.json', async (req) => {
      const period = (req.query as { period: string }).period;
      glMonths.push(period);
      const la = (rows: [string, string][]) => ({ ledger_accounts: rows.map(([id, value]) => ({ ledger_account_id: id, value })) });
      if (period === '202503..202503') return { debit_sums: la([['14', '20000.0'], ['11', '500.0']]), credit_sums: la([['14', '3000.0']]) };
      if (period === '202507..202507') return { debit_sums: la([['14', '25500.0']]), credit_sums: la([['14', '500.0']]) };
      return { debit_sums: la([]), credit_sums: la([]) };
    });
    glPeriods = glMonths;
    mb.get('/123/reports/assets.json', async () => [{ name: 'Laptop', purchase_date: '2025-03-01', purchase_value: '3200.0', investment: '3200.0', divestment: '0.0' }]);
    mb.get('/123/reports/balance_sheet.json', async (req) => {
      const end = (req.query as { period: string }).period === '202512..202512';
      return end
        ? {
            debit: {
              total: '33000.0',
              non_current_assets: [{ ledger_account_id: '10', value: '2560.0', children: [] }],
              current_assets: [
                { ledger_account_id: '11', value: '27440.0', children: [] },
                { ledger_account_id: '12', value: '3000.0', children: [] },
              ],
            },
            credit: {
              total: '33000.0',
              equity: [{ ledger_account_id: '13', value: '30000.0', children: [{ ledger_account_id: '14', value: '-41000.0', children: [] }] }],
              open_years: [],
              current_liabilities: [{ ledger_account_id: '15', value: '3000.0', children: [] }],
            },
          }
        : {
            debit: { total: '20000.0', current_assets: [{ ledger_account_id: '11', value: '20000.0', children: [] }] },
            credit: { total: '20000.0', equity: [{ ledger_account_id: '13', value: '20000.0', children: [] }] },
          };
    });
    mb.get('/123/reports/profit_loss.json', async () => ({
      revenue_by_ledger_account: { ledger_accounts: [{ ledger_account_id: '1', value: '60000.0' }] },
      direct_costs_by_ledger_account: { ledger_accounts: [{ ledger_account_id: '6', value: '5000.0' }] },
      expenses_by_ledger_account: {
        ledger_accounts: [
          { ledger_account_id: '2', value: '1200.4' },
          { ledger_account_id: '3', value: '800.0' },
          { ledger_account_id: '4', value: '640.0' },
        ],
      },
      other_income_expenses_by_ledger_account: { ledger_accounts: [{ ledger_account_id: '5', value: '359.6' }] },
      total_revenue: '60000.0',
      total_expenses: '7640.4',
      net_profit: '52000.0',
    }));
    mb.get('/123/time_entries.json', async () => []);
    const url = await mb.listen({ port: 0, host: '127.0.0.1' });
    h = await harness(emptyState(), new Date('2026-10-20T10:00:00Z'), { MONEYBIRD_API: url, MONEYBIRD_TOKEN_FILE: '/nonexistent' });
    const tok = join(h.dir, 'moneybird.token');
    writeFileSync(tok, 'x\n');
    h.ctx.config.MONEYBIRD_TOKEN_FILE = tok;
  });
  afterAll(async () => {
    await h.close();
    await mb.close();
  });

  it('flattens the balance per ledger account (a parent keeps only its own part)', () => {
    expect(balanceLedgers({ credit: { total: '30000.0', equity: [{ ledger_account_id: '13', value: '30000.0', children: [{ ledger_account_id: '14', value: '-41000.0', children: [] }] }] } })).toEqual([
      { ledgerId: '14', section: 'equity', side: 'credit', cents: -4_100_000 },
      { ledgerId: '13', section: 'equity', side: 'credit', cents: 7_100_000 },
    ]);
  });

  it('keeps lines without a ledger account and detects whether a parent includes its children', () => {
    // Shape like Marc's 2025 balance: activa € 10,16; EV € 930,82 with privé lines under it, result −€ 1.054,90.
    const inclusive = {
      debit: { total: '10.16', current_assets: [{ name: 'Vooruitbetaalde kosten', value: '10.16', children: [{ ledger_account_id: '20', value: '10.16', children: [] }] }] },
      credit: {
        total: '10.16',
        equity: [{ ledger_account_id: '13', value: '930.82', children: [{ name: 'Privé onttrekkingen', value: '-4000.0' }, { name: 'Privé stortingen', value: '-2446.18' }] }],
        open_years: [{ name: 'Resultaat 2025', value: '-1054.90' }],
        current_liabilities: [{ ledger_account_id: '15', value: '82.27' }, { ledger_account_id: '16', value: '51.68' }, { ledger_account_id: '17', value: '0.29' }],
      },
    };
    const inc = balanceLedgers(inclusive);
    const sum = (l: typeof inc, side: string) => l.filter((x) => x.side === side).reduce((t, x) => t + x.cents, 0);
    expect(sum(inc, 'debit')).toBe(1016);
    expect(sum(inc, 'credit')).toBe(1016);
    expect(inc.filter((x) => x.section === 'equity').reduce((t, x) => t + x.cents, 0)).toBe(93_082);
    expect(inc.find((x) => x.section === 'open_years')).toMatchObject({ cents: -105_490, name: 'Resultaat 2025' });
    // The same figures where a parent shows only its own booking.
    const own = {
      debit: { total: '10.16', current_assets: [{ ledger_account_id: '20', value: '10.16' }] },
      credit: { total: '10.16', equity: [{ ledger_account_id: '13', value: '7377.0', children: [{ ledger_account_id: '14', value: '-6446.18' }] }], open_years: [{ value: '-1054.90' }], current_liabilities: [{ ledger_account_id: '15', value: '134.24' }] },
    };
    const o = balanceLedgers(own);
    expect(o.filter((x) => x.section === 'equity').reduce((t, x) => t + x.cents, 0)).toBe(93_082);
    expect(sum(o, 'credit')).toBe(1016);
  });

  it('is not available before a Moneybird fetch', async () => {
    expect((await h.get('/api/ib/2025/onderneming/aangifte')).json()).toMatchObject({ available: false });
  });

  it('places every ledger account in a field, adds up, and checks the balance', async () => {
    expect((await h.send('POST', '/api/ib/2025/moneybird/import')).statusCode).toBe(200);
    const r = (await h.get('/api/ib/2025/onderneming/aangifte')).json();
    expect(r.available).toBe(true);
    const f = (key: string) => (r.wv.sections as Section[]).flatMap((s) => s.fields).find((x) => x.key === key)!;
    expect(f('omzet')).toMatchObject({ euro: 60_000, sources: [{ name: 'Omzet advies', how: 'RGS' }] });
    expect(f('uitbesteed').euro).toBe(5_000);
    expect(f('anderKosten').euro).toBe(1_200);
    expect(f('auto')).toMatchObject({ euro: 800, sources: [{ name: 'Brandstof', how: 'soort en naam' }] });
    expect(f('afsAnder').euro).toBe(640);
    // "Overige baten en lasten" as a cost (the sign that makes the lines add up to the net profit).
    expect(f('rentelasten').euro).toBe(360);
    expect(r.wv.saldo).toBe(52_000);
    expect(r.checks[0]).toMatchObject({ ok: true });

    const b = (side: 'activa' | 'passiva', key: string) => (r.balans[side].groups as { fields: BField[] }[]).flatMap((g) => g.fields).find((x) => x.key === key)!;
    expect(b('activa', 'bedrijfsmiddelen')).toMatchObject({ begin: 0, end: 2_560 });
    expect(b('activa', 'liquide')).toMatchObject({ begin: 20_000, end: 27_440 });
    expect(b('activa', 'debiteuren').end).toBe(3_000);
    expect(b('passiva', 'ondernemingsvermogen')).toMatchObject({ begin: 20_000, end: 30_000 });
    expect(b('passiva', 'omzetbelasting').end).toBe(3_000);
    expect(r.balans.activa.end).toBe(r.balans.passiva.end);
    // Privé: 20.000 + 52.000 − 30.000 = 42.000 net withdrawn; the privé ledger moved −41.000.
    expect(r.prive).toMatchObject({ vermogenBegin: 20_000, vermogenEind: 30_000, saldo: 42_000 });
    // Onttrekkingen and stortingen separately; together the saldo of the vermogensvergelijking.
    expect(r.prive).toMatchObject({ splitsing: 'moneybird', onttrekkingen: 45_500, stortingen: 3_500, verschil: 0 });
    expect(r.prive.onttrekkingen - r.prive.stortingen).toBe(r.prive.saldo);
    expect(r.prive.priveRekeningen).toEqual([{ name: 'Privé', mutatie: -41_000, onttrekking: 45_500, storting: 3_500 }]);
    expect(glPeriods).toHaveLength(12);
    expect(r.checks.some((c: { tekst: string }) => c.tekst.startsWith('Privé:'))).toBe(false);
    expect(r.kia).toMatchObject({ investeringen: 3_200, items: [{ name: 'Laptop' }] });
    expect(r.checks.some((c: { tekst: string }) => c.tekst.includes('zonder RGS-code') && c.tekst.includes('Brandstof'))).toBe(true);
  });

  it('recognises the privé accounts by RGS and name, within the equity only', () => {
    const L = (id: string, name: string, type: string | null, rgs: string | null) => ({ id, name, type, rgs, rgsName: null });
    // Marc's administration (25-10): no "privé" in the names of the accounts that matter.
    const found = priveLedgers([
      L('1', 'Btw privé gebruik', 'current_liabilities', 'BSchBepBtwOop'),
      L('2', 'Inkomstenbelasting en ZVW Marc Lonsain', 'equity', 'BEivKapProPri'),
      L('3', 'Onttrekkingen Marc Lonsain', 'equity', 'BEivKapProOvp'),
      L('4', 'Privé Marc Lonsain (kapitaal)', 'equity', 'BEivKapOnd'),
      L('5', 'Stortingen Marc Lonsain', 'equity', 'BEivKapPrsOps'),
      L('6', 'Privé', 'equity', null),
      L('7', 'Privégebruik auto', 'expenses', null),
    ]);
    expect(found.map((f) => [f.ledger.id, f.richting])).toEqual([
      ['2', 'onttrekking'],
      ['3', 'onttrekking'],
      ['5', 'storting'],
      ['6', 'beide'],
    ]);
  });

  it('splits privé into onttrekkingen and stortingen that add up to the saldo', () => {
    // Marc's 2025 from the balance: onttrekkingen −28.781,33 → −30.489,55; stortingen 21.330,85 → 24.043,29.
    // EV −73 + winst −1.055 − EV −124 = −1.004: per saldo 1.004 put in.
    const marc = splitPrive(
      [
        { name: 'Onttrekkingen Marc Lonsain', richting: 'onttrekking', mutatie: -3_048_955 + 2_878_133 },
        { name: 'Stortingen Marc Lonsain', richting: 'storting', mutatie: 2_404_329 - 2_133_085 },
        { name: 'Inkomstenbelasting en ZVW Marc Lonsain', richting: 'onttrekking', mutatie: 0 },
      ],
      -1_004,
    );
    expect(marc).toMatchObject({ onttrekkingen: 1_708, stortingen: 2_712, verschil: 0, splitsing: 'moneybird' });
    expect(marc.perRekening).toHaveLength(2);
    // A general "Privé" account with the general ledger: debit out, credit in; a rounding euro goes into the onttrekkingen.
    expect(splitPrive([{ name: 'Privé', richting: 'beide', mutatie: -300_600, debit: 400_040, credit: 99_440 }], 3_007)).toMatchObject({ onttrekkingen: 4_001, stortingen: 994, verschil: 0 });
    // Without the general ledger only its net change: on the side it is on.
    expect(splitPrive([{ name: 'Privé', richting: 'beide', mutatie: 99_400 }], -994)).toMatchObject({ onttrekkingen: 0, stortingen: 994, verschil: 0, splitsing: 'moneybird' });
    // The accounts do not explain the saldo: keep their split and report the difference.
    expect(splitPrive([{ name: 'Onttrekkingen', richting: 'onttrekking', mutatie: -400_000 }], 2_500)).toMatchObject({ onttrekkingen: 4_000, stortingen: 0, verschil: -1_500 });
    // No privé accounts: only the saldo, on the side it is on.
    expect(splitPrive([], -994)).toMatchObject({ onttrekkingen: 0, stortingen: 994, splitsing: 'saldo', verschil: 0 });
  });

  it('keeps Marc’s own choice of field per ledger account', async () => {
    const r = (await h.send('PUT', '/api/ib/2025/onderneming/mapping', { ledgerId: '2', field: 'verkoop' })).json();
    const f = (key: string) => (r.wv.sections as Section[]).flatMap((s) => s.fields).find((x) => x.key === key)!;
    expect(f('verkoop')).toMatchObject({ euro: 1_200, sources: [{ how: 'eigen keuze' }] });
    expect(f('anderKosten').euro).toBe(0);
    expect(r.wv.saldo).toBe(52_000);
    // A balance field for a P&L ledger account is refused.
    expect((await h.send('PUT', '/api/ib/2025/onderneming/mapping', { ledgerId: '2', field: 'liquide' })).statusCode).toBe(400);
    const back = (await h.send('PUT', '/api/ib/2025/onderneming/mapping', { ledgerId: '2', field: null })).json();
    expect((back.wv.sections as Section[]).flatMap((s) => s.fields).find((x) => x.key === 'anderKosten')!.euro).toBe(1_200);
  });

  it('lists what to fill in yourself, in the order of the return, with vooraf or zelf per field', async () => {
    await h.send('PUT', '/api/ib/onderneming/gegevens', { naam: 'MLC', kvk: '12345678' });
    const r = (await h.get('/api/ib/2025/zelf-invullen')).json();
    const keys = (r.onderdelen as { key: string }[]).map((o) => o.key);
    expect(keys.slice(0, 4)).toEqual(['partner', 'vooraf', 'kinderen', 'onderneming']);
    expect(keys).toContain('wv');
    expect(keys.indexOf('wv')).toBeLessThan(keys.indexOf('uitgaven'));
    const wv = r.onderdelen.find((o: { key: string }) => o.key === 'wv');
    expect(wv.items.find((i: { veld: string }) => i.veld.includes('Opbrengsten uit leveringen'))).toMatchObject({ euro: 60_000, herkomst: 'zelf' });
    const ond = r.onderdelen.find((o: { key: string }) => o.key === 'onderneming');
    expect(ond.items[1]).toMatchObject({ antwoord: '12345678', status: 'klaar' });
    expect(r.telling.zelf).toBeGreaterThan(5);
    expect((await h.send('PUT', '/api/ib/onderneming/gegevens', { kvk: '12' })).statusCode).toBe(400);
  });
});
