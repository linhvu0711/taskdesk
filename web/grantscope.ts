// What a yes to a request of a connector that asks you allows (server/vaultmcp.ts): the approval is per chat, account
// and mode for its minutes, so it covers every later call of that kind, not only the call that asked. A write grant
// covers reads too (vault.ts `activeGrant`), and the access ends at the latest after its minutes: sooner when the
// provider's token runs out first (vault.ts `approve`) or the chat may no longer use the account (`endForTask`). Every
// app shows this line on the request, with the asking call's own fields below it as an example. The one rule, also for
// how the account is named: web/grantscope.ts, its cases web/grantscope.cases.json (web/grantscope.test.ts, ios
// GrantScopeTests, android GrantScopeTest), ported to GrantScope.swift and GrantScope.kt; change the three together.

import { clip } from '../shared/text/clip.ts';

export type GrantScope = { key: string; vars: { account?: string; n: number } };

/** How every request names the account (web card, pushes, phones): its connector, else its email. Null: the account
 *  is gone (removed meanwhile), and the line says so in the person's language. */
export const grantAccount = (a: { connector?: string | null; email?: string | null } | null | undefined): string | null => a?.connector || a?.email || null;

/** The key and values for tr(): reading and writing, or reading only, with `account` (null: removed) for up to `minutes`. */
export function grantScope(mode: string, account: string | null, minutes: number): GrantScope {
  const write = mode === 'write';
  if (account === null) return { key: write ? 'Allows all reads and writes of this chat to a removed connector for up to {n} min' : 'Allows all reads of this chat from a removed connector for up to {n} min', vars: { n: minutes } };
  return { key: write ? 'Allows all reads and writes of this chat to {account} for up to {n} min' : 'Allows all reads of this chat from {account} for up to {n} min', vars: { account, n: minutes } };
}

/** The line in the person's language, through the caller's tr (useT's). */
export const grantScopeText = (tr: (key: string, vars?: Record<string, string | number>) => string, mode: string, account: string | null, minutes: number) => {
  const s = grantScope(mode, account, minutes);
  return tr(s.key, s.vars);
};

/** The line in English: the server's pushes (server/tools.ts, routes/sitelogins.ts), which server/push.ts puts into
 *  the person's language with web/i18n/<lang>/server.ts. */
export const grantScopeEnglish = (mode: string, account: string | null, minutes: number) => {
  const s = grantScope(mode, account, minutes);
  return s.key.replace('{account}', s.vars.account ?? '').replace('{n}', String(minutes));
};

/** A connector request's push body: what a yes allows first, then the chat and the asking call (cut at the end). */
export const grantPushBody = (mode: string, account: string | null, minutes: number, taskTitle: string, reason: string, max = 220) => clip(`${grantScopeEnglish(mode, account, minutes)} · ${taskTitle}: ${reason}`, max);
