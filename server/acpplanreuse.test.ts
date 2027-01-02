// An ACP agent keeps its process for a message sent while it worked: the plan it makes for that message is a row of its
// own after it, so the earlier turn keeps its plan and the step list stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpplan-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = path.join(dir, 'home');
for (const d of [process.env.TASKDESK_DATA, process.env.HOME]) fs.mkdirSync(d);
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
fs.writeFileSync(path.join(process.env.TASKDESK_DATA, 'providers.json'), JSON.stringify([{ id: 'cursor', kind: 'acp', name: 'Cursor', agent: 'cursor', models: [] }]));
const release = path.join(dir, 'release');
// Fake Cursor agent: its first turn plans and works until the test lets it go; its second plans anew, makes five tool
// calls, updates that plan and stays at work.
const bin = path.join(dir, 'fake-cursor');
fs.writeFileSync(
  bin,
  `#!${process.execPath}
const fs = require('node:fs');
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const update = (u) => out({ method: 'session/update', params: { sessionId: 's1', update: u } });
const plan = (...steps) => update({ sessionUpdate: 'plan', entries: steps.map(([content, status]) => ({ content, status })) });
let turns = 0;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'session/cancel') process.exit(0);
  if (m.method === 'session/new') out({ id: m.id, result: { sessionId: 's1' } });
  else if (m.method !== 'session/prompt') { if (m.id !== undefined && m.method) out({ id: m.id, result: m.method === 'initialize' ? { protocolVersion: 1 } : {} }); }
  else if (++turns === 1) {
    plan(['Old A', 'in_progress'], ['Old B', 'pending']);
    const poll = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(release)})) return;
      clearInterval(poll);
      out({ id: m.id, result: { stopReason: 'end_turn' } });
    }, 20);
  } else {
    plan(['New A', 'in_progress'], ['New B', 'pending']);
    for (let i = 0; i < 5; i++) update({ sessionUpdate: 'tool_call', toolCallId: 't' + i, title: 'ls', kind: 'execute', status: 'completed', rawInput: { command: 'ls' } });
    plan(['New A', 'completed'], ['New B', 'in_progress']);
  }
});
`,
  { mode: 0o755 },
);
process.env.TASKDESK_ACP_CURSOR_BIN = bin;

const store = await import('./store.ts');
const { send, stop, isRunning } = await import('./runner.ts');

test('an ACP plan made for a message sent while the agent worked is its own row, and the step list shows it', async () => {
  const { id } = store.createTask({ prompt: 'first', cwd: dir, provider: 'cursor', model: '' });
  const rows = () => store.getEvents(id).flatMap((e) => (e.kind === 'user' ? [e.text] : e.kind === 'tool' && e.name === 'TodoWrite' ? [JSON.parse(String(e.input)).todos.map((t: { content: string; status: string }) => `${t.content} ${t.status}`).join(', ')] : []));
  void send(id, 'first', 'wait', 'person');
  await until('the first plan', () => store.getTask(id)?.plan?.length === 2);
  await send(id, 'second', 'continue', 'person');
  fs.writeFileSync(release, '');
  await until('the updated second plan', () => rows().includes('New A completed, New B in_progress'));
  const shown = store.getTask(id)?.plan?.map((p) => p.content);
  stop(id);
  await until('the stop', () => !isRunning(id));
  assert.deepEqual(rows(), ['first', 'Old A in_progress, Old B pending', 'second', 'New A completed, New B in_progress']);
  assert.deepEqual(shown, ['New A', 'New B']);
});
