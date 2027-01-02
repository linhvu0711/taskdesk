import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-widgets-'));
const store = await import('./store.ts');
const pw = await import('./phonewidgets.ts');
const { allowed } = await import('./mobile.ts');

const mk = (o: Record<string, unknown> = {}) => store.createTask({ title: 'T', cwd: '/tmp', prompt: 'x', ...o } as never);
const text = (t: string) => ({ sizes: { small: { items: [{ type: 'text', text: t }] } } });
const none = () => null;
const cards = (id: string) => store.getEvents(id).filter((e) => e.kind === 'ask');
const said = (now?: number) => pw.listFor(null, now).flatMap((w) => w.entries.map((e) => (e.scenes.small!.cmds[0] as { s: string }).s));

test('nothing shows before the yes, and a no leaves nothing behind', () => {
  const t = mk();
  const { id } = pw.propose({ task: t, name: 'A', design: text('hi'), read: none });
  assert.equal(pw.listFor(null).length, 0);
  assert.equal(cards(t.id).length, 1);
  assert.throws(() => pw.propose({ task: t, name: 'B', design: text('x'), read: none }), /still waits/);
  assert.equal(pw.decide(t, id, 2, true), null);
  assert.ok(pw.decide(t, id, 1, false));
  assert.equal(pw.ownWidgets(t).length, 0);
});

test('one person never sees another one\'s widgets or values', () => {
  const a = mk({ owner: 'ann' });
  store.updateTask(a.id, { owner: 'ann' } as never);
  const t = store.getTask(a.id)!;
  const { id } = pw.propose({ task: t, name: 'Ann', design: text('ann'), read: none });
  assert.ok(pw.pendingScenes('ann', id, 1));
  assert.equal(pw.pendingScenes('bob', id, 1), null);
  pw.decide(t, id, 1, true);
  assert.deepEqual([pw.listFor('ann').length, pw.listFor('bob').length, pw.listFor(null).length], [1, 0, 0]);
  assert.equal(pw.change('bob', id, { remove: true }), false);
  pw.forgetPerson('ann');
  assert.equal(pw.listFor('ann').length, 0);
});

test('a new design waits for its own yes; back shows the one before', () => {
  const t = mk();
  const { id, card } = pw.propose({ task: t, name: 'A', design: text('one'), read: none });
  pw.decide(t, id, 1, true);
  store.patchEvent(t.id, card, { answered: true });
  pw.propose({ task: t, id, name: 'A2', design: text('two'), read: none });
  assert.deepEqual(said(), ['one']);
  assert.ok(pw.pendingScenes(null, id, 2));
  pw.decide(t, id, 2, true);
  assert.deepEqual(said(), ['two']);
  pw.change(null, id, { back: true });
  assert.deepEqual(said(), ['one']);
  assert.equal(pw.change(null, id, { back: true }), false);
  pw.change(null, id, { remove: true });
  assert.deepEqual(said(), []);
});

test('values need an approved source; another chat cannot touch the widget', () => {
  const t = mk(), other = mk();
  const { id } = pw.propose({ task: t, name: 'V', design: { ...text('{{v.temp}}'), data: { v: { kind: 'values' } } }, values: { temp: 3 }, read: none });
  assert.throws(() => pw.postValues(t, id, { temp: 4 }, {}, none), /not approved/);
  pw.decide(t, id, 1, true);
  pw.postValues(t, id, { temp: 4 }, {}, none);
  assert.deepEqual(said(), ['4']);
  assert.throws(() => pw.postValues(other, id, { temp: 5 }, {}, none), /no widget/);
  pw.change(null, id, { remove: true });
});

test('a living widget plans scenes only from its approved sources', () => {
  const t = mk();
  const { id } = pw.propose({ task: t, name: 'Day', mode: 'living', design: { ...text('first'), data: { t: { kind: 'todos' } } }, read: none });
  pw.decide(t, id, 1, true);
  const at = (h: number) => new Date(Date.UTC(2030, 0, 1, h)).toISOString();
  pw.plan(t, id, [{ from: at(12), design: text('noon') }, { from: at(8), design: text('morning') }], {}, none);
  assert.deepEqual(said(Date.UTC(2030, 0, 1, 7)), ['first', 'morning', 'noon']);
  assert.deepEqual(said(Date.UTC(2030, 0, 1, 9)), ['morning', 'noon']);
  assert.throws(() => pw.plan(t, id, [{ from: at(8), design: { ...text('x'), data: { c: { kind: 'chats' } } } }], {}, none), /did not approve chats/);
  pw.change(null, id, { remove: true });
});

test('lock screen sizes stay off until the person allows them', () => {
  const t = mk();
  const { id } = pw.propose({ task: t, name: 'L', design: { sizes: { ...text('a').sizes, circle: { items: [{ type: 'text', text: '3' }] } } }, read: none });
  pw.decide(t, id, 1, true);
  const w = () => pw.listFor(null)[0];
  assert.deepEqual([w().lockSizes, w().entries[0].scenes.circle], [true, undefined]);
  pw.change(null, id, { locked: true });
  assert.ok(w().entries[0].scenes.circle);
  pw.change(null, id, { remove: true });
});

test('pictures: real PNG or JPEG of a sane size, dropped with the widget', () => {
  const png = (w: number, h: number) => { const b = Buffer.alloc(64); Buffer.from('89504e470d0a1a0a', 'hex').copy(b); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  const t = mk();
  const design = { sizes: { small: { items: [{ type: 'image', image: 'map', alt: 'Map' }] } } };
  const go = (b: Buffer) => pw.propose({ task: t, name: 'P', design, pictures: { map: '/x.png' }, read: () => b });
  assert.throws(() => go(Buffer.from('<svg/>'.repeat(9))), /not a PNG/);
  assert.throws(() => go(png(9000, 10)), /1100/);
  const many = { sizes: { small: { items: ['a', 'b', 'c'].map((image) => ({ type: 'image', image, alt: image })) } } };
  let n = 1000;
  assert.throws(() => pw.propose({ task: t, name: 'P', design: many, pictures: { a: '/a.png', b: '/b.png', c: '/c.png' }, read: () => png(1000, n++) }), /3.0 million pixels/);
  pw.sweep(null);
  assert.deepEqual(fs.readdirSync(path.join(process.env.TASKDESK_DATA!, 'phone-widgets', 'pictures', 'me')), []);
  const { id } = go(png(480, 480));
  pw.decide(t, id, 1, true);
  const pic = (pw.listFor(null)[0].entries[0].scenes.small!.cmds[0] as { id: string }).id;
  assert.ok(pw.pictureFile(null, pic));
  assert.equal(pw.pictureFile(null, '../me.json'), null);
  assert.equal(pw.pictureFile('bob', pic), null);
  pw.change(null, id, { remove: true });
  assert.equal(pw.pictureFile(null, pic), null);
});

test('an incognito chat makes no widget, and its title is never read', () => {
  assert.throws(() => pw.propose({ task: { ...mk(), incognito: true } as never, name: 'X', design: text('x'), read: none }), /incognito/);
});

test('the phone may read and change widgets, not propose them', () => {
  assert.ok(allowed('GET', ['api', 'phone-widgets']));
  assert.ok(allowed('GET', ['api', 'phone-widgets', 'x', 'preview']));
  assert.ok(allowed('POST', ['api', 'phone-widgets', 'x']));
  assert.ok(!allowed('POST', ['api', 'phone-widgets']));
});

test('a hostile design is refused fast', () => {
  const t = mk();
  const go = (items: unknown[], values?: Record<string, unknown>) => pw.propose({ task: t, name: 'H', design: { data: { v: { kind: 'values' } }, sizes: { small: { items } } }, values, read: none });
  const fast = (f: () => void, why: RegExp) => { const at = performance.now(); assert.throws(f, why); assert.ok(performance.now() - at < 500); };
  fast(() => go([{ type: 'path', d: `M${'1'.repeat(23_000)}`, fill: '#000000' }]), /number that is too long/);
  fast(() => go([{ type: 'path', d: `M1 1A1 1${' '.repeat(23_000)}x`, fill: '#000000' }]), /path/);
  fast(() => go([{ type: 'path', d: 'M1 1L1e300 2', fill: '#000000' }]), /path/);
  const nest = (n: number): unknown => (n ? { type: 'each', of: 'v.l', max: 20, items: [nest(n - 1)] } : { type: 'text', text: '{{v.none}}' });
  fast(() => go([nest(4)], { l: Array(20).fill(1) }), /at most 1500 parts/);
  assert.equal(pw.ownWidgets(t).length, 0);
});

test('data that grows cuts the drawing, never the widget', () => {
  const t = mk();
  const row = Array.from({ length: 16 }, (_, x) => ({ type: 'rect', x, y: 0, w: 1, h: 1, fill: '#000000' }));
  const { id } = pw.propose({ task: t, name: 'G', design: { data: { v: { kind: 'values' } }, sizes: { small: { items: [{ type: 'each', of: 'v.l', max: 20, dy: 5, items: row }] }, medium: { items: [{ type: 'chart', kind: 'bars', of: 'v.r', x: 7.3, y: 1.1, w: 300.7, h: 90 }] } } }, values: { l: [1], r: [1] }, read: none });
  pw.decide(t, id, 1, true);
  const file = path.join(process.env.TASKDESK_DATA!, 'phone-widgets', 'me.json');
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  list.at(-1).values = { l: Array(20).fill(1), r: Array.from({ length: 90 }, (_, i) => i * 1234.567891 + 0.123456) };
  fs.writeFileSync(file, JSON.stringify(list));
  const s = pw.listFor(null).at(-1)!.entries[0].scenes;
  assert.equal(s.small!.cmds.length, 300);
  assert.equal(s.medium!.cmds.length, 1);
  pw.change(null, id, { remove: true });
});

test('a redesign keeps values sent meanwhile and asks again for the lock screen', () => {
  const t = mk();
  const design = { data: { v: { kind: 'values' } }, sizes: { small: { items: [{ type: 'text', text: '{{v.n}}' }] }, circle: { items: [{ type: 'text', text: '{{v.n}}' }] } } };
  const { id, card } = pw.propose({ task: t, name: 'K', design, values: { n: 1 }, read: none });
  pw.decide(t, id, 1, true);
  store.patchEvent(t.id, card, { answered: true });
  pw.change(null, id, { locked: true });
  pw.propose({ task: t, id, name: 'K', design, read: none });
  pw.postValues(t, id, { n: 2 }, {}, none);
  pw.decide(t, id, 2, true);
  assert.deepEqual(said(), ['2']);
  assert.equal(pw.listFor(null)[0].locked, false);
  pw.change(null, id, { remove: true });
});
