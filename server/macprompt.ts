// The text of the computer's Touch ID sheet for a website login, a card, a key or a 1Password change (loginsmac.ts,
// macitemlogins.ts). macOS draws the sheet itself: "“Dreamshift” wants to <reason>." in the computer's own language,
// every line bold. So the first line finishes macOS's sentence in that language, and one short line follows (who
// asks, how long, from which vault). No explanations there: the site comes first, since that is what the person
// checks; the agent's reason stays on the phone's popup and in the chat.
import { execFileSync } from 'node:child_process';
import { clipDots } from '../shared/text/clip.ts';
import { UI_LANGUAGES, type Lang } from '../web/i18n/server.ts';

export type { Lang };

let lang: Lang | null = null;
/** The computer's language (macOS: the first of AppleLanguages) when it is one of the app's (shared/i18n/languages.json),
 *  else English; read once. */
export function macLang(): Lang {
  if (lang) return lang;
  let first = '';
  try {
    // Prints a plist array: ( "de-DE", "en-DE" ).
    first = execFileSync('defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/[a-zA-Z]{2,3}(?:[-_][A-Za-z0-9]+)*/)?.[0] ?? '';
  } catch {
    first = process.env.LANG ?? '';
  }
  lang = UI_LANGUAGES.find((l) => new RegExp(`^${l.code}(?:[-_.]|$)`, 'i').test(first))?.code ?? 'en';
  return lang;
}
export const _setLang = (l: Lang | null) => void (lang = l);

/** Does a login's title only repeat its site ("Salesforce" for salesforce.com)? Then the sheet leaves it out (the
 *  phones' ApprovalFace.repeatsSite, same rule). */
export function repeatsSite(title: string, hosts: string[]): boolean {
  const t = title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (!t) return true;
  return hosts.some((h) => {
    const host = h.toLowerCase().replace(/^www\./, '');
    const parts = host.split('.');
    const name = (parts.length > 1 ? parts[parts.length - 2] : host).replace(/[^\p{L}\p{N}]/gu, '');
    return t === host.replace(/[^\p{L}\p{N}]/gu, '') || t === name;
  });
}

export function duration(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

type Line = { title: string; info: string };
/** Each vault the approval opens, once: always named, since a request can carry any vault's box. */
export const vaultList = (names: string[]) => [...new Set(names)].join(', ');
const join = (parts: (string | undefined | false)[]) => parts.filter((p): p is string => !!p && !!p.trim()).join(' · ');

/** A login: "sign you in to salesforce.com" + "Inbound Manager · 2 h · Work". */
export function loginLine(o: { sites: string[]; items: { title: string; host: string }[]; taskTitle: string; minutes: number; vaults: string[] }, l: Lang = macLang()): Line {
  const sites = o.sites.join(', ');
  const extra = o.items.filter((i) => !repeatsSite(i.title, [...o.sites, i.host])).map((i) => i.title);
  const title =
    l === 'de' ? `Dreamshift: dich bei ${sites} anmelden?`
    : l === 'es' ? `Dreamshift: ¿iniciar sesión en ${sites}?`
    : l === 'fr' ? `Dreamshift\u00a0: vous connecter à ${sites}\u202f?`
    : `Dreamshift: sign you in to ${sites}?`;
  return { title, info: join([extra.join(', '), o.taskTitle, duration(o.minutes), vaultList(o.vaults)]) };
}

/** A card: "pay €89.90 on bahn.de" when Dreamshift presses pay, "enter your card on bahn.de (€89.90)" when it only fills
 *  the form; + "Visa •••• 4242 · Book the train · Private". */
export function cardLine(o: { sites: string[]; amount?: string; card: string; taskTitle: string; submit?: boolean; vaults: string[] }, l: Lang = macLang()): Line {
  const sites = o.sites.join(', ');
  const pay = o.amount ? `${o.amount} ` : '';
  const sum = o.amount ? ` (${o.amount})` : '';
  const title =
    l === 'de' ? (o.submit ? `Dreamshift: ${pay}auf ${sites} bezahlen?` : `Dreamshift: deine Karte auf ${sites} eingeben${sum}?`)
    : l === 'es' ? (o.submit ? `Dreamshift: ¿pagar ${pay}en ${sites}?` : `Dreamshift: ¿introducir tu tarjeta en ${sites}${sum}?`)
    : l === 'fr' ? (o.submit ? `Dreamshift\u00a0: payer ${pay}sur ${sites}\u202f?` : `Dreamshift\u00a0: saisir votre carte sur ${sites}${sum}\u202f?`)
    : o.submit ? `Dreamshift: pay ${pay}on ${sites}?` : `Dreamshift: enter your card on ${sites}${sum}?`;
  return { title, info: join([o.card, o.taskTitle, vaultList(o.vaults)]) };
}

/** A connector's key: "let an agent use google-work" + "Find the booking · 30 min · Private". */
export function secretLine(o: { sites: string[]; taskTitle: string; minutes: number; vaults: string[] }, l: Lang = macLang()): Line {
  const sites = o.sites.join(', ');
  const title =
    l === 'de' ? `Dreamshift: einen Agenten ${sites} nutzen lassen?`
    : l === 'es' ? `Dreamshift: ¿dejar que un agente use ${sites}?`
    : l === 'fr' ? `Dreamshift\u00a0: autoriser un agent à utiliser ${sites}\u202f?`
    : `Dreamshift: let an agent use ${sites}?`;
  return { title, info: join([o.taskTitle, duration(o.minutes), vaultList(o.vaults)]) };
}

/** A 1Password change: its lines are what is approved, so they all stay. */
export function changeLine(o: { lines: string[]; taskTitle: string }, l: Lang = macLang()): Line {
  const title =
    l === 'de' ? 'Dreamshift: dein 1Password ändern?'
    : l === 'es' ? 'Dreamshift: ¿cambiar tu 1Password?'
    : l === 'fr' ? 'Dreamshift\u00a0: modifier votre 1Password\u202f?'
    : 'Dreamshift: change your 1Password?';
  return { title, info: [...o.lines, o.taskTitle].filter(Boolean).join('\n') };
}

/** A command on this computer (the Computer guard, macguardmac.ts). An approval of this step alone shows the whole
 *  request, since that is what is approved (native/macguard.swift cuts only past this length). One that lasts covers
 *  every chat's commands anyway, so it shows the start of this one without its folder, always with "…" when cut. */
export function commandInfo(reason: string, taskTitle: string, minutes: number): string {
  const what = minutes === 0 ? clipDots(reason, 1200) : clipDots(reason.trim().replace(/^run_on_mac in [^:]*: /, '').replace(/\s+/g, ' '), 60);
  return [what, clipDots(taskTitle, 120)].filter((x) => x.trim()).join('\n');
}
