// What a yes to a connector request allows, in the desktop app's dialog (grantscope.cjs): every case of
// web/grantscope.cases.json in every language, the same cases the web, the iPhone and Android run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { grantAccount, grantScope } = require('./grantscope.cjs');
const { tr } = require('./i18n.cjs');

const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'web', 'grantscope.cases.json'), 'utf8'));

test('every case of grantscope.cases.json, in every language', () => {
  assert.ok(file.cases.length >= 6);
  for (const c of file.cases) {
    const s = grantScope(c.mode, c.account, c.minutes);
    assert.equal(s.key, c.key, c.name);
    for (const lang of ['en', 'de', 'es', 'fr']) assert.equal(tr(lang, s.key, s.vars), c[lang], `${c.name} (${lang})`);
  }
});

test('every request names the account the same way', () => {
  for (const a of file.accounts) assert.equal(grantAccount(a.gone ? undefined : { connector: a.connector, email: a.email }), a.is, a.name);
});
