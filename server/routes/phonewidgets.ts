// The person's phone widgets (phonewidgets.ts). Agents propose with the `phone_widget` tool, never here.
//   GET  /api/phone-widgets                        every approved widget as scenes (the phones, Settings)
//   GET  /api/phone-widgets/<id>/preview?version=n the scenes on a card
//   GET  /api/phone-widgets/picture/<file>         a picture of a scene
//   POST /api/phone-widgets/<id>                   {remove} | {back} | {locked}: the person's own click only
import fs from 'node:fs';
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { byAgent } from '../ctx.ts';
import { change, listFor, pendingScenes, pictureFile } from '../phonewidgets.ts';
import { refreshSoon } from '../phonewidgetpush.ts';

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'phone-widgets') return false;
    const person = ctx.person ?? null;
    if (method === 'GET' && parts.length === 2) return json(res, 200, { widgets: listFor(person) });
    if (method === 'GET' && parts.length === 4 && parts[2] === 'picture') {
      const f = pictureFile(person, parts[3]);
      if (!f) return json(res, 404, { error: 'No such picture.' });
      res.writeHead(200, { 'content-type': f.endsWith('.png') ? 'image/png' : 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
      res.end(fs.readFileSync(f));
      return true;
    }
    if (method === 'GET' && parts.length === 4 && parts[3] === 'preview') {
      const scenes = pendingScenes(person, parts[2], Number(url.searchParams.get('version')));
      return scenes ? json(res, 200, { scenes }) : json(res, 404, { error: 'This design is gone.' });
    }
    if (method === 'POST' && parts.length === 3) {
      if (byAgent(ctx)) return json(res, 403, { error: 'Only the person changes their widgets, by their own click.' });
      const b = await readBody(req);
      if (!change(person, parts[2], { remove: b.remove === true, back: b.back === true, ...(typeof b.locked === 'boolean' ? { locked: b.locked } : {}) })) return json(res, 404, { error: 'No such widget.' });
      refreshSoon(person, true);
      return json(res, 200, { widgets: listFor(person) });
    }
    return false;
  });
}
