// A phone widget's card and settings through the routes: only the chat's owner, by their own tap. A teammate, another
// person and every agent get 403, and the card stays open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-widgetauthz-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
const person = (id: string, name: string, admin: boolean) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann', true), person('bob', 'Bob', true)] }));

const store = await import('./store.ts');
const pw = await import('./phonewidgets.ts');
const { callApi } = await import('./tools.ts');
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });

test('only the owner answers the card and changes the widget, by their own tap', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' });
  store.updateTask(t.id, { status: 'input' });
  const agent = { person: 'ann', actor: { kind: 'agent' as const, taskId: t.id, person: 'ann' }, via: t.id };
  const { id, card } = pw.propose({ task: t, name: 'R', design: { sizes: { small: { items: [{ type: 'text', text: 'hi' }] } } }, read: () => null });
  const yes = (who: Parameters<typeof callApi>[0]) => callApi(who, 'POST', `/api/tasks/${t.id}/reply`, { text: 'widget-yes', askId: card });
  for (const who of [agent, ctx('bob')]) {
    const r = await yes(who);
    assert.equal(r.status, 403, `${who === agent ? "agent" : "bob"}: ${JSON.stringify(r.body)}`);
  }
  assert.equal(pw.listFor('ann').length, 0);
  const ok = await yes(ctx('ann'));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(pw.listFor('ann').length, 1);
  const url = `/api/phone-widgets/${id}`;
  assert.equal((await callApi(agent, 'POST', url, { locked: true })).status, 403);
  assert.equal((await callApi(ctx('bob'), 'POST', url, { remove: true })).status, 404);
  assert.deepEqual((await callApi(ctx('bob'), 'GET', '/api/phone-widgets')).body, { widgets: [] });
  assert.equal((await callApi(ctx('bob'), 'GET', `${url}/preview?version=1`)).status, 404);
  assert.equal((await callApi(ctx('ann'), 'POST', url, { remove: true })).status, 200);
  assert.equal(pw.listFor('ann').length, 0);
});
