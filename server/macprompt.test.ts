import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardLine, changeLine, commandInfo, loginLine, repeatsSite, secretLine } from './macprompt.ts';

test('a login: the site in the first line, in the computer\'s language; who, how long and the vault in one line', () => {
  const o = { sites: ['salesforce.com'], items: [{ title: 'Salesforce', host: 'salesforce.com' }], taskTitle: 'Inbound Manager', minutes: 120, vaults: ['Work', 'Work'] };
  assert.deepEqual(loginLine(o, 'de'), { title: 'Dreamshift: dich bei salesforce.com anmelden?', info: 'Inbound Manager · 2 h · Work' });
  assert.deepEqual(loginLine(o, 'en'), { title: 'Dreamshift: sign you in to salesforce.com?', info: 'Inbound Manager · 2 h · Work' });
  // A login whose title says more than the site stays, in the same line.
  assert.equal(loginLine({ ...o, items: [{ title: 'Salesforce (Admin)', host: 'salesforce.com' }] }, 'en').info, 'Salesforce (Admin) · Inbound Manager · 2 h · Work');
  // Every vault the approval opens is named.
  assert.equal(loginLine({ ...o, vaults: ['Work', 'Private'] }, 'en').info, 'Inbound Manager · 2 h · Work, Private');
});

test('a card, a key and a change', () => {
  assert.deepEqual(cardLine({ sites: ['bahn.de'], amount: '€89.90', card: 'Visa •••• 4242', taskTitle: 'Train', submit: true, vaults: ['Private'] }, 'de'), { title: 'Dreamshift: €89.90 auf bahn.de bezahlen?', info: 'Visa •••• 4242 · Train · Private' });
  assert.deepEqual(secretLine({ sites: ['google-work'], taskTitle: 'Mail', minutes: 30, vaults: ['Private'] }, 'de'), { title: 'Dreamshift: einen Agenten google-work nutzen lassen?', info: 'Mail · 30 min · Private' });
  assert.deepEqual(changeLine({ lines: ['Change “GitHub” in Private', 'Username: a → b'], taskTitle: 'Fix' }, 'en'), { title: 'Dreamshift: change your 1Password?', info: 'Change “GitHub” in Private\nUsername: a → b\nFix' });
  // Who presses pay is part of what is approved.
  const form = { sites: ['bahn.de'], amount: '€89.90', card: 'Visa', taskTitle: 'Train', vaults: ['Private'] };
  assert.equal(cardLine({ ...form, submit: true }, 'en').title, 'Dreamshift: pay €89.90 on bahn.de?');
  for (const l of ['en', 'de', 'es', 'fr'] as const) assert.notEqual(cardLine({ ...form, submit: true }, l).title, cardLine({ ...form, submit: false }, l).title);
  assert.equal(cardLine({ ...form, submit: false }, 'en').title, 'Dreamshift: enter your card on bahn.de (€89.90)?');
  // French too: the name before its no-break space and colon (the rename's "Taskdesk:" missed it).
  assert.equal(loginLine({ sites: ['salesforce.com'], items: [], taskTitle: '', minutes: 0, vaults: [] }, 'fr').title, 'Dreamshift\u00a0: vous connecter à salesforce.com\u202f?');
  assert.equal(cardLine({ sites: ['bahn.de'], amount: '€89.90', card: 'Visa', taskTitle: '', submit: true, vaults: [] }, 'fr').title, 'Dreamshift\u00a0: payer €89.90 sur bahn.de\u202f?');
  assert.equal(secretLine({ sites: ['google-work'], taskTitle: '', minutes: 0, vaults: [] }, 'fr').title, 'Dreamshift\u00a0: autoriser un agent à utiliser google-work\u202f?');
  assert.equal(changeLine({ lines: [], taskTitle: '' }, 'fr').title, 'Dreamshift\u00a0: modifier votre 1Password\u202f?');
});

test('a command: this step alone shows the whole request, a longer approval only its start', () => {
  const reason = `run_on_mac in ~/Source: ${'x'.repeat(200)}\nrm -rf build\n[job 0123456789abcdef]`;
  assert.equal(commandInfo(reason, 'Build', 0), `${reason}\nBuild`);
  const short = commandInfo(reason, 'Build', 120).split('\n');
  assert.equal(short.length, 2);
  assert.match(short[0], /^x+…$/);
  assert.ok(short[0].length <= 61);
  assert.equal(commandInfo('ls', '', 120), 'ls');
  // A later line is never dropped without a sign.
  assert.equal(commandInfo('echo building\nrm -rf ~/Documents', 'Build', 120), 'echo building rm -rf ~/Documents\nBuild');
  assert.match(commandInfo(`echo building\n${'y'.repeat(80)}`, '', 120), /…$/);
});

test('the site rule matches the phones (ApprovalFaceTests, ApprovalFaceTest)', () => {
  assert.ok(repeatsSite('Salesforce', ['salesforce.com']));
  assert.ok(repeatsSite('salesforce.com', ['salesforce.com']));
  assert.ok(repeatsSite('GitHub', ['www.github.com']));
  assert.ok(repeatsSite('', ['example.com']));
  assert.ok(!repeatsSite('Salesforce (Admin)', ['salesforce.com']));
  assert.ok(!repeatsSite('Work account', ['salesforce.com']));
});
