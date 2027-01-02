// Tells the phones that their widgets changed: a silent push, after which the app loads them (the widget itself has no
// way to the server over the Dreamshift network). iOS lets few of these through per hour, so changes are collected.
import { onChange, listTasks } from './store.ts';
import { refreshWidgets } from './push.ts';
import { hasWidgets, stampOf } from './phonewidgets.ts';

const EVERY = 15 * 60_000;
const state = new Map<string | null, { sent: number; stamp: string; timer?: NodeJS.Timeout }>();

/** `now`: the person just changed or approved one, so it goes out at once. */
export function refreshSoon(person: string | null, now = false) {
  const s = state.get(person) ?? { sent: 0, stamp: '' };
  state.set(person, s);
  if (s.timer && !now) return;
  clearTimeout(s.timer);
  const wait = now ? 500 : Math.max(20_000, s.sent + EVERY - Date.now());
  s.timer = setTimeout(() => {
    s.timer = undefined;
    const stamp = stampOf(person);
    if (stamp === s.stamp) return;
    s.stamp = stamp;
    s.sent = Date.now();
    void refreshWidgets(person).catch((e: Error) => console.error(`[phone-widgets] push: ${e.message}`));
  }, wait);
  s.timer.unref();
}

/** Chats, to-dos and Bots all pass through the store's changes; the stamp decides whether a widget shows any of it. */
export function watchWidgets() {
  const due = new Set<string | null>();
  let timer: NodeJS.Timeout | undefined;
  onChange(() => {
    timer ??= setTimeout(() => {
      timer = undefined;
      for (const p of new Set(listTasks().map((t) => t.owner ?? null))) if (hasWidgets(p)) due.add(p);
      for (const p of due) refreshSoon(p);
      due.clear();
    }, 30_000).unref();
  });
}
