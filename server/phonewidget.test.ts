import assert from 'node:assert/strict';
import test from 'node:test';
import { designOf, lookup, sceneOf, scenesOf, segments, sourceKeys, WidgetError, type Ctx, type Layout } from '../web/phonewidget.ts';

const ctx: Ctx = { now: 0, strict: true, images: { map: 'abc' }, data: { todos: { count: 3, items: [{ id: 't1', title: 'Call the plumber' }, { id: 't2', title: 'Book train' }] }, goal: { latest: 6.4, target: 5, readings: [{ value: 13 }, { value: null }, { value: 6.4 }] }, empty: { items: [] } } };
const small = (items: unknown[], more: Partial<Layout> = {}) => sceneOf({ items, ...more }, 'small', ctx);

test('text takes its values from the data, never runs them', () => {
  const s = small([{ type: 'text', text: '{{todos.count}} left, {{constructor.name}}{{todos.items.0.title}}', x: 1, y: 2 }]);
  assert.equal(s.cmds.length, 1);
  assert.equal((s.cmds[0] as { s: string }).s, '3 left, Call the plumber');
  assert.equal(lookup(ctx.data, 'todos.items.length'), 2);
  assert.equal(lookup(ctx.data, '__proto__.x'), undefined);
});

test('a path becomes absolute M, L, C and Z', () => {
  for (const d of ['M1 1h4v4h-4z', 'm1 1q2 2 4 0t4 0', 'M10 10a5 5 0 0110 0', 'M0 0C1 1 2 2 3 3S5 5 6 6', 'M1e1 0L2e-1 3']) for (const [c] of segments(d)) assert.match(c, /^[MLCZ]$/);
  assert.deepEqual(segments('M1 1h4v4z'), [['M', 1, 1], ['L', 5, 1], ['L', 5, 5], ['Z']]);
  const end = segments('M10 10a5 5 0 0110 0').at(-1)!;
  assert.deepEqual(end.slice(-2), [20, 10]);
  for (const d of ['', 'L1 1', 'M1', 'M1 1 X2', 'M1 1<script>', '5 5M1 1']) assert.throws(() => segments(d), WidgetError, d);
});

test('arcs of a ring: full, more than half, none', () => {
  const d = (to: number) => small([{ type: 'arc', cx: 80, cy: 80, r: 40, to, stroke: '#000' }]).cmds as { d: string }[];
  assert.match(d(1)[0].d, /Z$/);
  assert.match(d(0.25)[0].d, /120 80$/);
  assert.equal(d(0).length, 0);
});

test('each draws one row per item, with its own link, and none for an empty list', () => {
  const row = (of: string) => small([{ type: 'each', of, dy: 20, open: 'chat:{{item.id}}', items: [{ type: 'text', text: '{{item.title}}' }] }]);
  assert.deepEqual(row('todos.items').cmds.map((c) => (c as { y: number }).y), [0, 20]);
  assert.deepEqual(row('todos.items').links.map((l) => l.to), ['chat:t1', 'chat:t2']);
  assert.equal(row('empty.items').cmds.length, 0);
});

test('links only open Dreamshift', () => {
  for (const open of ['https://x.example', 'javascript:1', 'chat:../x']) assert.throws(() => small([], { open }), WidgetError);
  assert.equal(small([], { open: 'todos' }).to, 'todos');
});

test('every block and chart draws; missing readings are left out', () => {
  const kinds = [{ kind: 'number', value: '{{todos.count}}' }, { kind: 'text', value: 'Hi' }, { kind: 'list', of: 'todos.items' }, { kind: 'chart', of: 'goal.readings', mark: '{{goal.target}}', value: '6.4 min' }, { kind: 'chart', chart: 'bars', of: 'goal.readings' }, { kind: 'ring', share: 0.4, value: '40%' }, { kind: 'countdown', to: '2027-01-02T18:00:00+01:00' }];
  for (const k of kinds) assert.ok(small([{ type: 'block', title: 'T', ...k }]).cmds.length > 1, k.kind);
  for (const k of kinds) assert.ok(small([{ type: 'block', ...k }]).cmds.every((c) => c.t !== 'path' || !/NaN|Infinity/.test(c.d)));
});

test('a picture needs a known name and a description', () => {
  assert.equal((small([{ type: 'image', image: 'map', alt: 'A map' }]).cmds[0] as { id: string }).id, 'abc');
  assert.throws(() => small([{ type: 'image', image: 'toString', alt: 'x' }]), WidgetError);
  assert.throws(() => small([{ type: 'image', image: 'map' }]), /alt/);
});

test('wrong designs are refused with the place', () => {
  assert.throws(() => small([{ type: 'text' }]), /sizes\.small\.items\[0\]\.text/);
  assert.throws(() => small([{ type: 'rect', fill: 'red' }]), /colour/);
  assert.throws(() => small([{ type: 'html' }]), /type must be/);
  assert.throws(() => small(Array.from({ length: 301 }, () => ({ type: 'text', text: 'a' }))), /at most 300/);
  assert.throws(() => designOf({ sizes: { circle: { items: [] } } }), /small, medium or large/);
  assert.throws(() => designOf({ sizes: { small: { items: [] } }, data: { x: { kind: 'files' } } }), /kind/);
  assert.throws(() => designOf({ sizes: { small: { items: ['x'.repeat(70_000)] } } }), /64 KB/);
});

test('an approval covers the sources, whatever they are called', () => {
  const a = designOf({ data: { a: { kind: 'todos' }, g: { kind: 'goal', bot: 'b1' } }, sizes: { small: { items: [] } } });
  const b = designOf({ data: { z: { kind: 'goal', bot: 'b1' }, y: { kind: 'todos', limit: 3 } }, sizes: { small: { items: [] } } });
  assert.deepEqual(sourceKeys(a), sourceKeys(b));
  assert.deepEqual(Object.keys(scenesOf(a, ctx)), ['small']);
});

test("a chart's target line may be any value", () => {
  const s = sceneOf({ items: [{ type: 'chart', of: 'v', mark: 12000, x: 0, y: 0, w: 100, h: 100 }] }, 'small', { data: { v: [9000, 11000] }, images: {}, now: 0 });
  assert.match((s.cmds.at(-1) as { d: string }).d, /^M 0 0 L 100 0$/);
});
