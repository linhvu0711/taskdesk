// What a yes to a connector request allows (web/grantscope.ts): every case of web/grantscope.cases.json in every
// language, the same cases the iPhone (GrantScopeTests) and Android (GrantScopeTest) run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grantAccount, grantPushBody, grantScope } from './grantscope.ts';
import { serverTextIn } from './i18n/server.ts';
import { translate, type Lang } from './i18n.ts';

type Case = { name: string; mode: string; account: string | null; minutes: number; key: string } & Record<Lang, string>;
type AccountCase = { name: string; connector?: string | null; email?: string; gone?: boolean; is: string | null };
const file = JSON.parse(readFileSync(new URL('./grantscope.cases.json', import.meta.url), 'utf8')) as { cases: Case[]; accounts: AccountCase[] };
const cases = file.cases;

test('every case of grantscope.cases.json, in every language', () => {
  assert.ok(cases.length >= 6);
  for (const c of cases) {
    const s = grantScope(c.mode, c.account, c.minutes);
    assert.equal(s.key, c.key, c.name);
    for (const lang of ['en', 'de', 'es', 'fr'] as const) assert.equal(translate(lang, s.key, s.vars), c[lang], `${c.name} (${lang})`);
  }
});

test("a connector request's push says the same, in the person's language (web/i18n/<lang>/server.ts)", () => {
  const w = cases.find((c) => c.mode === 'write' && c.account)!;
  const r = cases.find((c) => c.mode === 'read' && c.account)!;
  const gone = cases.find((c) => c.account === null)!;
  for (const lang of ['en', 'de', 'es', 'fr'] as const) {
    assert.equal(serverTextIn(lang, grantPushBody(w.mode, w.account, w.minutes, 'Mail the offer', 'gmail_send to: "a@example.com"')), `${w[lang]} · Mail the offer: gmail_send to: "a@example.com"`, lang);
    assert.equal(serverTextIn(lang, grantPushBody(r.mode, r.account, r.minutes, 'Find the booking', 'gmail_search q: "booking"')), `${r[lang]} · Find the booking: gmail_search q: "booking"`, lang);
  }
  for (const lang of ['en', 'de', 'es', 'fr'] as const) assert.equal(serverTextIn(lang, grantPushBody(gone.mode, null, gone.minutes, 'Mail', 'x')), `${gone[lang]} · Mail: x`, `removed (${lang})`);
  // A long call is cut at its end: what a yes allows stays whole.
  const long = grantPushBody('write', 'Gmail', 30, 'Mail', 'x'.repeat(400));
  assert.equal(long.length <= 220, true);
  assert.ok(serverTextIn('de', long).startsWith('Erlaubt bis zu 30 Min. alle Lese- und Schreibzugriffe dieses Chats auf Gmail · Mail: x'));
});

test('every request names the account the same way (the accounts of grantscope.cases.json)', () => {
  assert.ok(file.accounts.length >= 5);
  for (const a of file.accounts) assert.equal(grantAccount(a.gone ? undefined : { connector: a.connector, email: a.email }), a.is, a.name);
});
