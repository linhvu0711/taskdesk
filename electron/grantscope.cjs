// What a yes to a connector request allows, in the desktop app's own dialog (devicekey.cjs askText): the port of
// web/grantscope.ts, with the same cases (web/grantscope.cases.json, grantscope.test.cjs) and the words in i18n.cjs.
// Change the four together (web, iPhone, Android, here).

/** How every request names the account: its connector, else its email; null: the account is gone. */
const grantAccount = (a) => (a && (a.connector || a.email)) || null;

/** The key and values for i18n's tr/t: reading and writing, or reading only, with the account (null: removed) for up to `minutes`. */
function grantScope(mode, account, minutes) {
  const write = mode === 'write';
  if (account === null || account === undefined) return { key: write ? 'Allows all reads and writes of this chat to a removed connector for up to {n} min' : 'Allows all reads of this chat from a removed connector for up to {n} min', vars: { n: minutes } };
  return { key: write ? 'Allows all reads and writes of this chat to {account} for up to {n} min' : 'Allows all reads of this chat from {account} for up to {n} min', vars: { account, n: minutes } };
}

module.exports = { grantAccount, grantScope };
