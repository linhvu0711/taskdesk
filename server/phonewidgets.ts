// Phone widgets (docs/phone-widgets.md): what agents propose for the phone's home screen, what the person approved, and
// the scenes the phones draw. An agent only proposes; a design or a data source shows after the person's own tap.
// A living widget is approved by its data sources: its agent then plans scenes over the day within exactly those.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { writeFileAtomic } from '../kit/lib/writeatomic.cjs';
import { clip } from '../shared/text/clip.ts';
import { DATA_DIR, addEvent, getEvents, getTask, isHiddenTask, listTasks, patchEvent, type Task } from './store.ts';
import { myTodos } from './issues.ts';
import { needingRowsFor } from './push.ts';
import { metrics, goalLatest, goalOnTarget } from './goaltypes.ts';
import { designOf, LOCK_SIZES, scenesOf, sourceKeys, WidgetError, type Design, type Scene, type Size, type Source } from '../web/phonewidget.ts';

type Pictures = Record<string, string>;
export type Version = { n: number; at: number; design: Design; images: Pictures };
type Planned = { from: number; design: Design; images: Pictures };
export type PhoneWidget = {
  id: string;
  owner: string | null;
  task: string;
  name: string;
  mode: 'canvas' | 'living';
  /** Approved designs, oldest first; the last one shows. */
  versions: Version[];
  /** Waits for the person's answer on its card. */
  pending?: Version & { card?: string; name: string; values?: Record<string, unknown> };
  /** Living: the scenes after the approved first design, by start time. */
  plan?: Planned[];
  /** What its agent posts itself (source "values"). */
  values: Record<string, unknown>;
  valuesAt?: number;
  /** The iPhone's lock screen sizes may show. */
  locked: boolean;
  updatedAt: number;
};

const DIR = () => path.join(DATA_DIR, 'phone-widgets');
const fileOf = (person: string | null) => path.join(DIR(), `${person ?? 'me'}.json`);
const MAX_WIDGETS = 30;
const KEEP = 5;

function load(person: string | null): PhoneWidget[] {
  try {
    return JSON.parse(fs.readFileSync(fileOf(person), 'utf8')) as PhoneWidget[];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}
function save(person: string | null, list: PhoneWidget[]) {
  fs.mkdirSync(DIR(), { recursive: true, mode: 0o700 });
  writeFileAtomic(fileOf(person), JSON.stringify(list), { mode: 0o600 });
}

// ---- pictures -----------------------------------------------------------------------------------------------------

const MAX_PICTURE = 1_500_000;
const typeOfPicture = (b: Buffer) => (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : null);
/** The side lengths, so a small file that unpacks to a huge picture never reaches a widget (30 MB of memory on iOS). */
function sideOf(b: Buffer): [number, number] | null {
  if (typeOfPicture(b) === 'png') return b.length > 24 ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
  return null;
}

function keepPictures(person: string | null, files: Record<string, string>, read: (f: string) => Buffer | null): Pictures {
  const out: Pictures = {};
  for (const [name, file] of Object.entries(files)) {
    if (!/^[a-z][a-zA-Z0-9_-]{0,30}$/.test(name)) throw new WidgetError(`picture name "${name}" is not allowed`);
    const b = read(file);
    if (!b) throw new WidgetError(`picture "${name}" cannot be read: a .png or .jpg under ~/ui-walkthroughs, at most 1.5 MB`);
    const ext = typeOfPicture(b), side = sideOf(b);
    if (!ext || !side) throw new WidgetError(`picture "${name}" is not a PNG or JPEG`);
    if (Math.max(...side) > 1100) throw new WidgetError(`picture "${name}" is ${side.join(' x ')}: at most 1100 pixels a side (3 per design point)`);
    const id = `${createHash('sha256').update(b).digest('hex').slice(0, 32)}.${ext}`;
    const dir = path.join(DIR(), 'pictures', person ?? 'me');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(dir, id))) writeFileAtomic(path.join(dir, id), b, { mode: 0o600 });
    out[name] = id;
  }
  return out;
}
/** After a refused design: the pictures it brought go. */
export const sweep = (person: string | null) => dropPictures(person, load(person));
/** A picture of this person's widgets, by its id. */
export function pictureFile(person: string | null, id: string): string | null {
  if (!/^[0-9a-f]{32}\.(?:png|jpg)$/.test(id)) return null;
  const f = path.join(DIR(), 'pictures', person ?? 'me', id);
  return fs.existsSync(f) ? f : null;
}
const picturesOf = (w: PhoneWidget) => [...w.versions, ...(w.plan ?? []), ...(w.pending ? [w.pending] : [])].flatMap((v) => Object.values(v.images));
function dropPictures(person: string | null, list: PhoneWidget[]) {
  const used = new Set(list.flatMap(picturesOf));
  const dir = path.join(DIR(), 'pictures', person ?? 'me');
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!used.has(f)) fs.rmSync(path.join(dir, f), { force: true });
}

// ---- data ---------------------------------------------------------------------------------------------------------

const mine = (t: Task, person: string | null) => (person === null || t.owner === person) && !t.incognito;

/** The values of one source, always the widget's owner's own: never a teammate's and never an incognito chat's. */
function read(s: Source, w: Pick<PhoneWidget, 'owner' | 'values'>, now: number): unknown {
  const me = w.owner;
  switch (s.kind) {
    case 'values':
      return w.values;
    case 'todos': {
      const open = myTodos(me).filter((i) => !i.done && i.status !== 'backlog').sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9') || b.updatedAt - a.updatedAt);
      return { count: open.length, items: open.slice(0, s.limit ?? 8).map((i) => ({ id: i.id, title: i.text, due: i.due ?? '' })) };
    }
    case 'chats': {
      const needs = needingRowsFor(me, now).filter((t) => mine(t, me));
      const working = listTasks().filter((t) => mine(t, me) && !isHiddenTask(t) && t.status === 'working');
      const rows = (l: Task[]) => l.slice(0, s.limit ?? 5).map((t) => ({ id: t.id, title: t.title }));
      return { needs: needs.length, working: working.length, items: rows(needs), workingItems: rows(working) };
    }
    case 'routines': {
      const jobs = listTasks()
        .filter((t) => mine(t, me) && t.workflow)
        .flatMap((t) => t.workflow!.jobs.filter((j) => !j.paused && j.nextRunAt > now).map((j) => ({ id: t.id, title: j.title || t.bot?.name || t.title, at: j.nextRunAt })))
        .sort((a, b) => a.at - b.at);
      return { count: jobs.length, next: jobs[0] ?? null, items: jobs.slice(0, s.limit ?? 5) };
    }
    case 'goal': {
      const t = getTask(s.bot);
      const g = t && mine(t, me) ? metrics(t.bot).find((m) => !s.goal || m.id === s.goal) : undefined;
      if (!g) return {};
      const latest = goalLatest(g);
      return { name: g.metric, unit: g.unit, target: g.target, latest, onTarget: goalOnTarget(g), readings: g.readings.slice(-90).map((r) => ({ at: r.at, value: r.value })) };
    }
  }
}
const dataOf = (d: Design, w: Pick<PhoneWidget, 'owner' | 'values'>, now: number) => Object.fromEntries(Object.entries(d.data).map(([k, s]) => [k, read(s, w, now)]));
const draw = (d: Design, images: Pictures, w: Pick<PhoneWidget, 'owner' | 'values'>, now: number, strict = false) => scenesOf(d, { data: dataOf(d, w, now), images, now, strict });
/** An agent's design drawn once with every limit, also what its pictures take in a phone's widget (iOS: 30 MB in all). */
function check(d: Design, images: Pictures, w: Pick<PhoneWidget, 'owner' | 'values'>, now: number) {
  for (const [size, s] of Object.entries(draw(d, images, w, now, true))) {
    const ids = new Set(s.cmds.flatMap((c) => (c.t === 'image' ? [c.id] : [])));
    let pixels = 0;
    for (const id of ids) {
      const f = pictureFile(w.owner, id), side = f && sideOf(fs.readFileSync(f));
      if (side) pixels += side[0] * side[1];
    }
    if (pixels > 2_500_000) throw new WidgetError(`the pictures of ${size} have ${(pixels / 1e6).toFixed(1)} million pixels together: at most 2.5`);
  }
}

/** What a source is called on the card, in plain words. */
function sourceLine(s: Source): string {
  switch (s.kind) {
    case 'todos': return 'the titles of your open to-dos';
    case 'chats': return 'the titles of your chats that need you or are at work';
    case 'routines': return 'the names and times of your scheduled jobs';
    case 'goal': return `a goal of the Bot "${getTask(s.bot)?.bot?.name ?? s.bot}"`;
    case 'values': return 'values this chat sends itself';
  }
}

// ---- what an agent may do -----------------------------------------------------------------------------------------

export type Propose = { task: Task; id?: string; name: string; why?: string; mode?: 'canvas' | 'living'; design: unknown; values?: Record<string, unknown>; pictures?: Record<string, string>; read: (f: string) => Buffer | null };

/** Every source must be the owner's: a card never offers data they could not open themselves. */
function checkSources(d: Design, owner: string | null) {
  for (const s of Object.values(d.data)) if (s.kind === 'goal') {
    const t = getTask(s.bot);
    if (!t || !mine(t, owner) || !metrics(t.bot).some((m) => !s.goal || m.id === s.goal)) throw new WidgetError(`no Bot goal of this person for "${s.bot}"`);
  }
}
function checkValues(v: Record<string, unknown>) {
  if (JSON.stringify(v).length > 32 * 1024) throw new WidgetError('values are bigger than 32 KB');
  return v;
}

/** Puts a design up for approval: a new widget, or a new version of this chat's own. */
export function propose(p: Propose): { id: string; card: string } {
  const owner = p.task.owner ?? null;
  if (p.task.incognito) throw new WidgetError('an incognito chat makes no widgets');
  // A new widget whose card was closed without an answer leaves nothing behind.
  const list = load(owner).filter((w) => w.versions.length || w.id === p.id || (w.task !== p.task.id && getTask(w.task)));
  const old = p.id ? list.find((w) => w.id === p.id && w.task === p.task.id) : undefined;
  if (p.id && !old) throw new WidgetError(`this chat has no widget ${p.id}`);
  if (getEvents(p.task.id).some((e) => e.kind === 'ask' && !e.answered && !e.closed && e.proposal?.kind === 'widget')) throw new WidgetError('a widget of this chat still waits for an answer: do not ask again');
  if (!old && list.length >= MAX_WIDGETS) throw new WidgetError(`there are already ${MAX_WIDGETS} widgets`);
  const name = clip(p.name.trim(), 40);
  if (!name) throw new WidgetError('the widget needs a name');
  const design = designOf(p.design);
  checkSources(design, owner);
  const now = Date.now();
  // They wait with the design: what shows now keeps its own values until the yes.
  const values = p.values && checkValues({ ...old?.values, ...p.values });
  const images = { ...(old?.versions.at(-1)?.images ?? {}), ...keepPictures(owner, p.pictures ?? {}, p.read) };
  const w: PhoneWidget = old ?? { id: randomUUID().slice(0, 8), owner, task: p.task.id, name, mode: p.mode ?? 'canvas', versions: [], values: {}, locked: false, updatedAt: now };
  check(design, images, { owner, values: values ?? old?.values ?? {} }, now);
  const n = (w.versions.at(-1)?.n ?? 0) + 1;
  const reads = [...new Set(Object.values(design.data).map(sourceLine))];
  const living = w.mode === 'living';
  const lock = Object.keys(design.sizes).some((s) => LOCK_SIZES.includes(s as Size));
  const card = addEvent(p.task.id, {
    kind: 'ask',
    question: old?.versions.length ? `Change the widget "${name}"?` : living ? `Add the living widget "${name}"?` : `Add the widget "${name}"?`,
    context: [
      p.why ? clip(p.why.trim(), 400) : '',
      `It reads: ${reads.length ? reads.join('; ') : 'nothing, its content is fixed'}.`,
      living ? 'Its agent changes the design over the day without asking again, only with the data named here.' : '',
      lock ? 'It also has an iPhone lock screen size, which stays off until you allow it.' : '',
    ].filter(Boolean).join('\n\n'),
    options: [
      { label: old?.versions.length ? 'Use the new design' : 'Add widget', reply: 'widget-yes' },
      { label: 'No thanks', reply: 'widget-no' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'widget', widget: w.id, version: n },
  }).id;
  w.pending = { n, at: now, design, images, card, name, ...(p.values ? { values: p.values } : {}) };
  save(owner, old ? list : [...list, w]);
  return { id: w.id, card };
}

/** New values for an approved widget, without a card: the person approved this source. */
export function postValues(task: Task, id: string, values: Record<string, unknown>, pictures: Record<string, string>, readFile: (f: string) => Buffer | null): PhoneWidget {
  const { list, w } = ownOf(task, id);
  const v = w.versions.at(-1);
  if (!v) throw new WidgetError('the person has not approved this widget yet');
  if (!Object.values(v.design.data).some((s) => s.kind === 'values') && Object.keys(values).length) throw new WidgetError('this widget does not read "values": propose a design that does');
  const unknown = Object.keys(pictures).filter((k) => !(k in v.images));
  if (unknown.length) throw new WidgetError(`the approved design has no picture called ${unknown.join(', ')}`);
  w.values = checkValues({ ...w.values, ...values });
  const fresh = keepPictures(w.owner, pictures, readFile);
  // A living widget's planned scenes use the same pictures by name.
  for (const one of [v, ...(w.plan ?? [])]) one.images = { ...one.images, ...fresh };
  for (const one of [v, ...(w.plan ?? [])]) check(one.design, one.images, w, Date.now());
  w.valuesAt = Date.now();
  w.updatedAt = Date.now();
  save(w.owner, list);
  dropPictures(w.owner, list);
  return w;
}

/** A living widget's scenes: new designs without a card, but only with the sources the person approved. */
export function plan(task: Task, id: string, scenes: { from: string; design: unknown }[], pictures: Record<string, string>, readFile: (f: string) => Buffer | null): PhoneWidget {
  const { list, w } = ownOf(task, id);
  const v = w.versions.at(-1);
  if (!v) throw new WidgetError('the person has not approved this widget yet');
  if (w.mode !== 'living') throw new WidgetError('only a living widget changes its design without asking: propose the new design');
  if (scenes.length > 24) throw new WidgetError('at most 24 scenes');
  const allowed = new Set(sourceKeys(v.design));
  const images = { ...v.images, ...keepPictures(w.owner, pictures, readFile) };
  const next = scenes.map((s) => {
    const from = Date.parse(s.from);
    if (!Number.isFinite(from)) throw new WidgetError(`"${s.from}" is not a time`);
    const design = designOf(s.design);
    const extra = sourceKeys(design).filter((k) => !allowed.has(k));
    if (extra.length) throw new WidgetError(`the person did not approve ${extra.join(', ')}: propose the widget again with that source`);
    check(design, images, w, Date.now());
    return { from, design, images };
  });
  w.plan = next.sort((a, b) => a.from - b.from);
  w.updatedAt = Date.now();
  save(w.owner, list);
  dropPictures(w.owner, list);
  return w;
}

function ownOf(task: Task, id: string) {
  const list = load(task.owner ?? null);
  const w = list.find((x) => x.id === id && x.task === task.id);
  if (!w) throw new WidgetError(`this chat has no widget ${id}`);
  return { list, w };
}

// ---- what the person does -----------------------------------------------------------------------------------------

/** The answer on the card (routes/tasks.ts answerProposal, which lets only the owner's own tap in). */
export function decide(task: Task, id: string, version: number, yes: boolean): PhoneWidget | null {
  const owner = task.owner ?? null;
  const list = load(owner);
  const w = list.find((x) => x.id === id && x.task === task.id);
  if (!w?.pending || w.pending.n !== version) return null;
  const { card: _card, name, values, ...v } = w.pending;
  delete w.pending;
  if (yes) {
    // A plan was made for the old design's approval: it ends with it.
    delete w.plan;
    w.name = name;
    if (values) w.values = { ...w.values, ...values };
    w.valuesAt = Date.now();
    // The lock screen was allowed for the design before: this one may show more there.
    w.locked = false;
    w.versions = [...w.versions, v].slice(-KEEP);
    w.updatedAt = Date.now();
  }
  const rest = yes || w.versions.length ? list : list.filter((x) => x !== w);
  save(owner, rest);
  dropPictures(owner, rest);
  return w;
}

/** Remove, back to the design before, or the lock screen switch: the person's own settings of a widget. */
export function change(person: string | null, id: string, what: { remove?: boolean; back?: boolean; locked?: boolean }): boolean {
  const list = load(person);
  const w = list.find((x) => x.id === id);
  if (!w) return false;
  if (what.remove) {
    if (w.pending?.card) patchEvent(w.task, w.pending.card, { answered: true, closed: 'The widget was removed.' });
    const rest = list.filter((x) => x !== w);
    save(person, rest);
    dropPictures(person, rest);
    return true;
  }
  if (what.back) {
    if (w.versions.length < 2) return false;
    w.versions.pop();
    delete w.plan;
  }
  if (typeof what.locked === 'boolean') w.locked = what.locked;
  w.updatedAt = Date.now();
  save(person, list);
  return true;
}

// ---- what the phones draw ------------------------------------------------------------------------------------------

export type Entry = { from: number; scenes: Partial<Record<Size, Scene>> };
export type Shown = { id: string; name: string; mode: PhoneWidget['mode']; task: string; locked: boolean; canGoBack: boolean; lockSizes: boolean; asOf: number; entries: Entry[] };

/** One widget as the phones draw it: what shows now and, for a living one, what follows by itself, also offline. */
function shown(w: PhoneWidget, now: number): Shown | null {
  const v = w.versions.at(-1);
  if (!v) return null;
  const all: Planned[] = [{ from: 0, design: v.design, images: v.images }, ...(w.plan ?? [])];
  const first = all.findLastIndex((p) => p.from <= now);
  const lockSizes = all.some((p) => LOCK_SIZES.some((s) => p.design.sizes[s]));
  const entries = all.slice(first).flatMap((p): Entry[] => {
    try {
      const scenes = draw(p.design, p.images, w, now);
      if (!w.locked) for (const s of LOCK_SIZES) delete scenes[s];
      return [{ from: p.from, scenes }];
    } catch (e) {
      // Data of another shape than at the check: this scene is left out, the others still show.
      console.error(`[phone-widgets] ${w.id}: ${(e as Error).message}`);
      return [];
    }
  });
  // Nothing but the agent's own values: as old as the last ones it sent, so a phone can say so.
  const own = Object.values(v.design.data), asOf = own.length && own.every((s) => s.kind === 'values') ? (w.valuesAt ?? w.updatedAt) : now;
  // Without any scene it stays listed, so the person can remove it.
  return { id: w.id, name: w.name, mode: w.mode, task: w.task, locked: w.locked, canGoBack: w.versions.length > 1, lockSizes, asOf, entries: entries.length ? entries : [{ from: 0, scenes: {} }] };
}
export const listFor = (person: string | null, now = Date.now()): Shown[] => load(person).flatMap((w) => shown(w, now) ?? []);

/** The design on a card, for its preview. */
export function pendingScenes(person: string | null, id: string, version: number, now = Date.now()): Partial<Record<Size, Scene>> | null {
  const w = load(person).find((x) => x.id === id);
  const v = w?.pending?.n === version ? w.pending : w?.versions.find((x) => x.n === version);
  return w && v ? draw(v.design, v.images, { owner: w.owner, values: v === w.pending ? { ...w.values, ...w.pending.values } : w.values }, now) : null;
}
export const ownWidgets = (task: Task) => load(task.owner ?? null).filter((w) => w.task === task.id).map((w) => ({ id: w.id, name: w.name, mode: w.mode, approved: w.versions.length > 0, waiting: !!w.pending, reads: w.versions.length ? sourceKeys(w.versions.at(-1)!.design) : [] }));
export const hasWidgets = (person: string | null) => load(person).some((w) => w.versions.length);
/** Changes when what a phone draws changes; the clock alone does not count. */
export const stampOf = (person: string | null) => createHash('sha256').update(JSON.stringify(listFor(person).map(({ asOf: _, ...w }) => w))).digest('hex').slice(0, 16);
/** A person taken off the server: their widgets and pictures go. */
export function forgetPerson(person: string) {
  fs.rmSync(fileOf(person), { force: true });
  fs.rmSync(path.join(DIR(), 'pictures', person), { recursive: true, force: true });
}
