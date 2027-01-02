// After the Chrome extension reconnects, a running chat's browser_mac goes on: its client connects again, has its tabs
// back, and a page chrome-devtools-mcp leaves open is closed. The stand-in extension forgets every client with its
// connection and announces tabs only to a client that asked (Target.setAutoAttach), as background.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chromebridge-reconnect-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_MODE = 'server';

const cb = await import('./chromebridge.ts');
const P = 'alice';
const token = cb.getOrCreateBridgeToken(P);
const clientWss = new WebSocketServer({ noServer: true });
const srv = http.createServer();
srv.on('upgrade', (req, sock, head) => {
  const u = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (u.pathname === '/chromebridge') cb.handleChromeBridgeUpgrade(req, sock, head, { person: P, actor: { kind: 'person', person: P } });
  else clientWss.handleUpgrade(req, sock, head, (ws) => cb.attachBridgeClient(P, ws, { taskId: u.searchParams.get('task')! }));
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
const base = `ws://127.0.0.1:${(srv.address() as net.AddressInfo).port}`;
after(() => {
  cb._resetChromeBridges();
  srv.close();
  srv.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true });
});

type Msg = { cid: number; id?: number | string; ctl?: number; method?: string; sessionId?: string; params: { targetId: string }; listTabs?: boolean; shareTab?: number; unshareTab?: number; clientGone?: boolean };
/** Chrome's tabs outlive the extension's connection: tab id -> its address. */
const tabs = new Map<number, string>([[1, 'https://mail.example']]);
let nextTab = 2;
let looksAt = 0;
/** Tab ids that show another page than before (Chrome started again). */
const renumbered = new Set<number>();
const targetOf = (id: number) => (renumbered.has(id) ? `N${id}` : `T${id}`);

async function extension() {
  const ws = new WebSocket(`${base}/chromebridge?token=${token}`, { headers: { origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' } });
  const clients = new Map<number, { auto: boolean; may: Set<number> }>();
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as Msg;
    if (m.clientGone) return void clients.delete(m.cid);
    if (m.listTabs) return send({ ctlReply: m.ctl, result: [...tabs].map(([id, url]) => ({ id, targetId: targetOf(id), title: '', url, active: looksAt === id })) });
    if (m.cid === undefined) return;
    if (!clients.has(m.cid)) clients.set(m.cid, { auto: false, may: new Set() });
    const c = clients.get(m.cid)!;
    const announce = (id: number) => send({ cid: m.cid, method: 'Target.attachedToTarget', params: { sessionId: `s${m.cid}-${id}`, targetInfo: { targetId: `T${id}`, type: 'page', url: tabs.get(id) }, waitingForDebugger: false } });
    const reply = (result: unknown) => send({ cid: m.cid, id: m.id, result });
    if (m.shareTab) {
      c.may.add(m.shareTab);
      if (c.auto) announce(m.shareTab);
      return send({ ctlReply: m.ctl, result: { tabId: m.shareTab, targetId: `T${m.shareTab}` } });
    }
    if (m.unshareTab) {
      c.may.delete(m.unshareTab);
      return send({ ctlReply: m.ctl, result: { ok: true } });
    }
    if (m.method === 'Target.setAutoAttach') {
      c.auto = true;
      reply({});
      setTimeout(() => c.may.forEach(announce), 20); // the extension looks each tab up after its answer
    } else if (m.method === 'Target.createTarget') {
      const id = nextTab++;
      tabs.set(id, 'about:blank');
      c.may.add(id);
      reply({ targetId: `T${id}` });
      if (c.auto) announce(id);
    } else if (m.method === 'Target.closeTarget') {
      const id = Number(m.params.targetId.slice(1));
      if (!c.may.has(id)) return send({ cid: m.cid, id: m.id, error: { message: 'no such target' } });
      tabs.delete(id);
      send({ cid: m.cid, method: 'Target.targetDestroyed', params: { targetId: m.params.targetId } });
      reply({ success: true });
    } else if (m.method && m.method !== 'Runtime.evaluate') reply({});
  });
  await new Promise((r) => ws.once('open', r));
  await until('the extension is online', () => cb.chromeBridgeOnline(P).online);
  return { ws, send, clients };
}

/** A browser client as Puppeteer is one: it asks for its tabs once, and knows them when setAutoAttach is answered. */
async function client(task: string) {
  const ws = new WebSocket(`${base}/cdp?task=${task}`);
  const pages = new Map<string, string>(); // targetId -> sessionId
  const waiting = new Map<number, (m: { result?: { targetId?: string }; error?: unknown }) => void>();
  let id = 0;
  const call = (method: string, params: unknown = {}, sessionId?: string) =>
    new Promise<{ result?: { targetId?: string }; error?: unknown }>((r) => {
      waiting.set(++id, r);
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  let closed = 0;
  ws.on('close', (code) => {
    closed = code;
    for (const r of waiting.values()) r({ error: 'closed' });
  });
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString()) as { id?: number; method?: string; params: { sessionId: string; targetInfo: { targetId: string } } };
    if (m.id !== undefined) return void (waiting.get(m.id)?.(m as never), waiting.delete(m.id));
    if (m.method === 'Target.attachedToTarget') pages.set(m.params.targetInfo.targetId, m.params.sessionId);
    if (m.method === 'Target.detachedFromTarget') for (const [t, s] of pages) if (s === m.params.sessionId) pages.delete(t);
  });
  await new Promise((r) => ws.once('open', r));
  await call('Target.setAutoAttach', { autoAttach: true, flatten: true });
  return { ws, pages, call, closed: () => closed };
}

test('after a reconnect the chat has its tabs again and new ones are announced; its cut calls fail at once', async () => {
  const ext = await extension();
  const a = await client('tA');
  await cb.shareChromeTab(P, 'tA', 1);
  await a.call('Target.createTarget', { url: 'about:blank' });
  await until('both tabs', () => a.pages.size === 2);
  const cut = a.call('Runtime.evaluate', {}, a.pages.get('T2'));
  ext.ws.terminate();
  assert.ok((await cut).error, 'the call in flight does not hang');
  assert.equal(a.closed(), 1012);
  assert.equal(cb.chromeBridgeReturning(P), true);

  // The next call comes while the extension is still away: it waits for it.
  const again = client('tA');
  const other = client('tB');
  await new Promise((r) => setTimeout(r, 50)); // allow: both have to ask while the extension is away
  const ext2 = await extension();
  const a2 = await again;
  assert.deepEqual([...a2.pages.keys()].sort(), ['T1', 'T2'], 'known with the first answer, no second look needed');
  assert.deepEqual([...(await other).pages.keys()], [], 'another chat gets none of them');
  await a2.call('Target.createTarget', { url: 'about:blank' });
  await until('the new tab', () => a2.pages.has('T3'));

  // Its own tab stays its own when it takes back a share on it.
  await cb.shareChromeTab(P, 'tA', 2);
  await cb.unshareChromeTab(P, 'tA', 2);
  assert.equal((await a2.call('Page.enable', {}, a2.pages.get('T2'))).error, undefined, 'its session goes on');
  assert.equal((await a2.call('Target.closeTarget', { targetId: 'T2' })).error, undefined);

  // A client that ended on its own (the browser tool stops when idle): the next one has the tabs too.
  a2.ws.close();
  await until('the client left', () => cb.chromeBridgeStatus(P).clients === 1);
  const a3 = await client('tA');
  assert.deepEqual([...a3.pages.keys()].sort(), ['T1', 'T3']);

  // Detached by the client: it hears so, as from Chrome (Puppeteer waits for it when it closes a page).
  await a3.call('Target.detachFromTarget', { sessionId: a3.pages.get('T3') });
  await until('the detached event', () => !a3.pages.has('T3'));
  await cb.unshareChromeTab(P, 'tA', 1);
  for (const w of [a3.ws, (await other).ws]) w.close();
  ext2.ws.close();
  await until('offline', () => !cb.chromeBridgeOnline(P).online);
});

test('taskPages: a failed new_page closes its tab, closeLast only a tab the agent opened', async () => {
  tabs.clear();
  tabs.set(1, 'https://mail.example');
  const ext = await extension();
  const a = await client('tC');
  const pages = cb.taskPages(P, 'tC');
  const open = async () => `${(await a.call('Target.createTarget', { url: 'about:blank' })).result!.targetId}`;

  const before = await open();
  const o = pages.opening();
  const failed = await open();
  assert.equal(await o.failed(), true);
  o.done();
  assert.deepEqual([...tabs.keys()].map((t) => `T${t}`), ['T1', before], `${failed} is closed, the earlier one stays`);

  // A page that asks something stays for handle_dialog.
  const o2 = pages.opening();
  const asks = await open();
  await until('its session', () => a.pages.has(asks));
  const sessionId = a.pages.get(asks)!;
  ext.send({ cid: Number(/^s(\d+)-/.exec(sessionId)![1]), sessionId, method: 'Page.javascriptDialogOpening', params: { type: 'alert' } });
  await a.call('Target.getTargets');
  assert.equal(await o2.failed(), false);
  o2.done();
  assert.ok(tabs.has(Number(asks.slice(1))));

  assert.equal(await pages.closeLast(), false, 'two pages are open');
  await a.call('Target.closeTarget', { targetId: asks });
  await until('one page', () => a.pages.size === 1);
  assert.equal(await pages.closeLast(), true);
  await until('no page', () => a.pages.size === 0);

  await cb.shareChromeTab(P, 'tC', 1);
  await until('the shared tab', () => a.pages.has('T1'));
  assert.equal(await pages.closeLast(), false, "never the person's own tab");
  assert.deepEqual([...tabs.keys()], [1]);

  // The connection drops while a page opens: its tab is closed once the extension is back.
  const o3 = pages.opening();
  const cut = await open();
  ext.ws.terminate();
  await until('the client was told', () => a.closed() === 1012);
  assert.equal(await o3.failed(), false);
  o3.done();
  assert.ok(tabs.has(Number(cut.slice(1))));
  // Another computer's Chrome connects first: the tab is not there, and nothing is taken for closed.
  const here = new Map(tabs);
  tabs.clear();
  const other = await extension();
  assert.equal(await o3.failed(), false);
  for (const [id, url] of here) tabs.set(id, url);
  // Meanwhile Chrome started again and gives the shared tab's id to another page: the chat does not get that one.
  renumbered.add(1);
  const ext2 = await extension();
  await until('the tab of the failed call is closed', () => tabs.size === 1);
  const c = await client('tC');
  assert.deepEqual([...c.pages.keys()], []);
  assert.equal((await cb.listChromeTabs(P, 'tC'))[0].shared, false);

  // A tab the person looks at by then stays, and the chat has it again.
  const o4 = pages.opening();
  looksAt = Number(`${(await c.call('Target.createTarget', { url: 'about:blank' })).result!.targetId}`.slice(1));
  ext2.ws.terminate();
  await until('the client was told', () => c.closed() === 1012);
  await o4.failed();
  o4.done();
  const ext3 = await extension();
  await until('the person has it', async () => [...(await client('tC')).pages.keys()].join() === `T${looksAt}`);
  assert.ok(tabs.has(looksAt));
  other.ws.close();
  ext3.ws.close();
});
