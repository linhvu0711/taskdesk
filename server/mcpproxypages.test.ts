// browser_mac's page calls (ProxyOpts.pages): what chrome-devtools-mcp leaves open is closed, and the agent reads so.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-proxy-pages-'));
process.env.TASKDESK_DATA = dir;
const { proxyServer, closeProxies } = await import('./mcpproxy.ts');
const { registerEngineServers, dropEngineServers, handleEngineMcp } = await import('./enginemcp.ts');
after(() => {
  dropEngineServers('t');
  closeProxies();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The real package's own words: an update that changes them must show here. */
const PKG = path.join(import.meta.dirname, '../node_modules/chrome-devtools-mcp/out/Default/gen/src/tools/');
const { CLOSE_PAGE_ERROR } = (await import(path.join(PKG, 'ToolDefinition.js'))) as { CLOSE_PAGE_ERROR: string };
const { closePage } = (await import(path.join(PKG, 'pages.js'))) as { closePage: () => { description: string } };

const SERVER = `
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const a = params?.arguments ?? {};
    const text = t => ({ content: [{ type: 'text', text: t }] });
    const result = method === 'initialize' ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'b', version: '1' } }
      : method === 'tools/list' ? { tools: [{ name: 'close_page', description: ${JSON.stringify(closePage().description)}, inputSchema: { type: 'object' } }] }
      : params.name === 'close_page' ? text(${JSON.stringify(CLOSE_PAGE_ERROR)} + '\\n## Pages\\n1: about:blank [selected]')
      : a.url === 'bad' ? { ...text('## Pages\\n1: about:blank (about:blank) [selected]\\nError: net::ERR_FAILED'), isError: true } : text('## Pages\\n1: ok [selected]');
    setTimeout(() => console.log(JSON.stringify({ jsonrpc: '2.0', id, result })), a.url === 'slow' ? 50 : 0);
  });
`;

test('a failed new_page leaves no tab, close_page closes the last page, and the tool list says so', async () => {
  const log: string[] = [];
  let closes = true;
  const pages = {
    opening: () => (log.push('open'), { done: () => void log.push('done'), failed: async () => (log.push('failed'), closes) }),
    closeLast: async () => (log.push('last'), closes),
  };
  registerEngineServers('t', { b: proxyServer('b', { command: process.execPath, args: ['-e', SERVER] }, dir, { pages }) });
  const ask = async (method: string, params?: unknown) => ((await handleEngineMcp('t', 'b', { id: 1, method, params } as never)) as { result: { tools: { description: string }[]; content: { text: string }[]; isError?: boolean } }).result;
  const call = (name: string, args = {}) => ask('tools/call', { name, arguments: args });
  await ask('initialize', { protocolVersion: '2025-06-18' });
  assert.equal((await ask('tools/list')).tools[0].description, 'Closes the page by its index.');

  assert.match((await call('new_page', { url: 'ok' })).content[0].text, /1: ok/);
  const bad = await call('new_page', { url: 'bad' });
  assert.deepEqual([bad.isError, bad.content[0].text], [true, 'Error: net::ERR_FAILED\nThe new tab was closed again.']);
  const last = await call('close_page', { pageId: 1 });
  assert.match(last.content[0].text, /^Closed the page\./);
  assert.deepEqual(log.splice(0), ['open', 'done', 'open', 'failed', 'done', 'last']);

  // Two at once: the second starts when the first has its tab, so its failure never closes that one.
  await Promise.all([call('new_page', { url: 'slow' }), call('new_page', { url: 'bad' })]);
  assert.deepEqual(log, ['open', 'done', 'open', 'failed', 'done']);

  // Not closed (the person's own tab, the extension is away): the browser tool's own words stay.
  closes = false;
  assert.match((await call('new_page', { url: 'bad' })).content[0].text, /about:blank/);
  assert.ok((await call('close_page', { pageId: 1 })).content[0].text.startsWith(CLOSE_PAGE_ERROR));
});
