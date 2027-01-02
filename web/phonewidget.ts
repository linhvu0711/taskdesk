// Widgets for the phone's home screen that agents design (docs/phone-widgets.md). One pure file for the server and the
// web: it checks a design and turns it, with its data, into a scene of four simple commands (path, text, timer, image).
// Only scenes reach the phones, so a new block or chart needs no app release and an agent's text never runs as code.
import { clipDots } from '../shared/text/clip.ts';

/** The canvas of each size in design points; a phone scales it to its own widget. */
export const SIZES = {
  small: [160, 160],
  medium: [340, 160],
  large: [340, 356],
  circle: [72, 72],
  bar: [160, 72],
} as const;
export type Size = keyof typeof SIZES;
/** The iPhone's lock screen sizes: shown only after the person allowed this widget there. */
export const LOCK_SIZES: readonly Size[] = ['circle', 'bar'];
export const isSize = (s: string): s is Size => Object.hasOwn(SIZES, s);

/** A colour in light and in dark. */
export type Ink = [string, string];
/** With `b` a gradient over the shape's own box; the angle is CSS's: 90 from left to right, 180 from top to bottom. */
export type Paint = { a: Ink; b?: Ink; angle?: number };
export type Cmd =
  | { t: 'path'; d: string; fill?: Paint; stroke?: Ink; sw?: number; dash?: number[]; round?: true; accent?: true }
  | { t: 'text'; x: number; y: number; w: number; h: number; s: string; size: number; weight: number; font: Font; color: Ink; align: Align; lines: number; rotate?: number; accent?: true }
  | { t: 'timer'; x: number; y: number; w: number; h: number; to: number; size: number; weight: number; font: Font; color: Ink; align: Align; accent?: true }
  | { t: 'image'; x: number; y: number; w: number; h: number; r: number; id: string; alt: string };
export type Link = { x: number; y: number; w: number; h: number; to: string };
export type Scene = { w: number; h: number; bg: Paint; cmds: Cmd[]; links: Link[]; to?: string; label: string };
type Font = 'sans' | 'serif' | 'rounded' | 'mono';
type Align = 'left' | 'center' | 'right';

/** Where a widget's values come from: the card names each one, and only these are ever read. */
export type Source =
  | { kind: 'todos'; limit?: number }
  | { kind: 'routines'; limit?: number }
  | { kind: 'chats'; limit?: number }
  | { kind: 'goal'; bot: string; goal?: string }
  | { kind: 'values' };
export type Layout = { bg?: unknown; items: unknown[]; open?: string; label?: string };
export type Design = { data: Record<string, Source>; sizes: Partial<Record<Size, Layout>> };

export const MAX_DESIGN = 64 * 1024;
const MAX_CMDS = 300;
const MAX_WORK = 1500;
const MAX_PATH = 24_000;
const FONTS: readonly string[] = ['sans', 'serif', 'rounded', 'mono'];
const KINDS: readonly string[] = ['todos', 'routines', 'chats', 'goal', 'values'];

export class WidgetError extends Error {}
const bad = (m: string): never => {
  throw new WidgetError(m);
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- values -------------------------------------------------------------------------------------------------------

/** `goal.latest`, `todos.items.0.title`: a plain lookup of own fields, never an expression. */
export function lookup(data: Obj, path: string): unknown {
  let v: unknown = data;
  for (const k of path.trim().split('.')) {
    if (v === null || typeof v !== 'object' || !Object.hasOwn(v, k)) return undefined;
    v = (v as Obj)[k];
  }
  return v;
}

const plain = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v * 100) / 100) : typeof v === 'boolean' ? String(v) : '');
export const fillText = (s: string, data: Obj): string => s.replace(/\{\{([^{}]{1,120})\}\}/g, (_, p: string) => plain(lookup(data, p)));

function num(v: unknown, data: Obj, what: string, or?: number): number {
  if (v === undefined && or !== undefined) return or;
  const one = typeof v === 'string' ? /^\{\{([^{}]{1,120})\}\}$/.exec(v.trim()) : null;
  const got = one ? lookup(data, one[1]) : v;
  // A value that is not there yet draws as the default (0), a wrong constant is the agent's mistake.
  if (one && typeof got !== 'number') return or ?? 0;
  if (typeof got !== 'number' || !Number.isFinite(got)) return bad(`${what} must be a number`);
  return Math.max(-4000, Math.min(4000, got));
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const long = (h: string) => (h.length === 4 ? `#${[...h.slice(1)].map((c) => c + c).join('')}` : h).toLowerCase();
function ink(v: unknown, what: string, or?: Ink): Ink {
  if (v === undefined && or) return or;
  if (typeof v === 'string' && HEX.test(v)) return [long(v), long(v)];
  if (isObj(v) && typeof v.light === 'string' && typeof v.dark === 'string' && HEX.test(v.light) && HEX.test(v.dark)) return [long(v.light), long(v.dark)];
  return bad(`${what} must be a colour like "#1a2b3c" or {"light": "#…", "dark": "#…"}`);
}
function paint(v: unknown, what: string, data: Obj): Paint {
  if (isObj(v) && v.from !== undefined) return { a: ink(v.from, `${what}.from`), b: ink(v.to, `${what}.to`), angle: num(v.angle, data, `${what}.angle`, 90) };
  return { a: ink(v, what) };
}

// ---- paths --------------------------------------------------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100) / 100;
type Seg = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];
const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** An SVG path as absolute M, L, C and Z only: the whole path language the phones need to know. */
export function segments(d: string): Seg[] {
  if (d.length > MAX_PATH) bad('a path is too long');
  const out: Seg[] = [];
  let x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0;
  let prev = '';
  const re = /([a-z])([^a-z]*)/gi;
  // "1e-3" has a letter in a number: written out first, so the letters left are commands.
  // Separators as one space and no endless numbers first: every pattern below then reads the text in one pass.
  const flat = d.replace(/[\s,]+/g, ' ');
  if (/[\d.]{25}/.test(flat)) bad('a path has a number that is too long');
  const text = flat.replace(/(?<![\d.])[-+]?(?:\d+(?:\.\d*)?|\.\d+)e[-+]?\d+/gi, (n) => ` ${Number(n).toFixed(6)}`);
  if (/^[\s,]*[^\s,a-z]/i.test(text)) bad('a path starts with M');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const C = m[1].toUpperCase();
    const n = ARGS[C];
    if (n === undefined) return bad(`path command ${m[1]} is not known`);
    if (!out.length && C !== 'M') return bad('a path starts with M');
    const rel = m[1] !== C;
    // An arc's two flags may be written without a space ("a5 5 0 0110 0").
    const raw = C === 'A' ? m[2].replace(/((?:^|[\s,]*)[-+]?[\d.]+[\s,]+[-+]?[\d.]+[\s,]+[-+]?[\d.]+[\s,]+)([01])[\s,]*([01])[\s,]*/g, '$1$2 $3 ') : m[2];
    const a = (raw.match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)/g) ?? []).map(Number);
    if (raw.replace(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)/g, '').replace(/[\s,]/g, '')) return bad('a path has something that is not a number');
    if (a.some((v) => Math.abs(v) > 100_000)) return bad('a path has a number that is too big');
    if (n === 0) {
      if (a.length) return bad('Z takes no numbers');
      out.push(['Z']);
      x = sx; y = sy; prev = 'Z';
      continue;
    }
    if (!a.length || a.length % n) return bad(`path command ${m[1]} needs ${n} numbers each`);
    for (let i = 0; i < a.length; i += n) {
      const p = a.slice(i, i + n);
      const X = (v: number) => (rel ? x + v : v);
      const Y = (v: number) => (rel ? y + v : v);
      const curve = (x1: number, y1: number, x2: number, y2: number, ex: number, ey: number) => {
        out.push(['C', x1, y1, x2, y2, ex, ey]);
        x = ex; y = ey;
      };
      if (C === 'M' || C === 'L') {
        const nx = X(p[0]), ny = Y(p[1]);
        x = nx; y = ny;
        if (C === 'M' && i === 0) { sx = x; sy = y; out.push(['M', x, y]); } else out.push(['L', x, y]);
      } else if (C === 'H') { x = X(p[0]); out.push(['L', x, y]); }
      else if (C === 'V') { y = Y(p[0]); out.push(['L', x, y]); }
      else if (C === 'C' || C === 'S') {
        const q = C === 'C' ? p : [0, 0, ...p];
        const first = C === 'C' ? [X(q[0]), Y(q[1])] : /[CS]/.test(prev) ? [2 * x - cx, 2 * y - cy] : [x, y];
        const x2 = X(q[2]), y2 = Y(q[3]), ex = X(q[4]), ey = Y(q[5]);
        curve(first[0], first[1], x2, y2, ex, ey);
        cx = x2; cy = y2;
      } else if (C === 'Q' || C === 'T') {
        const qx = C === 'Q' ? X(p[0]) : /[QT]/.test(prev) ? 2 * x - cx : x;
        const qy = C === 'Q' ? Y(p[1]) : /[QT]/.test(prev) ? 2 * y - cy : y;
        const ex = X(p[C === 'Q' ? 2 : 0]), ey = Y(p[C === 'Q' ? 3 : 1]);
        curve(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey);
        cx = qx; cy = qy;
      } else {
        const ex = X(p[5]), ey = Y(p[6]);
        for (const c of arcCurves(x, y, p[0], p[1], p[2], !!p[3], !!p[4], ex, ey)) curve(...c);
        x = ex; y = ey;
      }
      prev = C;
    }
  }
  if (!out.length) bad('a path is empty');
  return out;
}

/** SVG's endpoint arc as cubics (the SVG specification, appendix B.2.4). */
function arcCurves(x1: number, y1: number, rx: number, ry: number, deg: number, large: boolean, sweep: boolean, x2: number, y2: number): [number, number, number, number, number, number][] {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (x1 === x2 && y1 === y2) return [];
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  const f = (deg * Math.PI) / 180, cos = Math.cos(f), sin = Math.sin(f);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const px = cos * dx + sin * dy, py = -sin * dx + cos * dy;
  const k = (px * px) / (rx * rx) + (py * py) / (ry * ry);
  if (k > 1) { rx *= Math.sqrt(k); ry *= Math.sqrt(k); }
  const den = rx * rx * py * py + ry * ry * px * px;
  const q = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
  const ux = (q * rx * py) / ry, uy = (-q * ry * px) / rx;
  const cx = cos * ux - sin * uy + (x1 + x2) / 2, cy = sin * ux + cos * uy + (y1 + y2) / 2;
  const t1 = Math.atan2((py - uy) / ry, (px - ux) / rx);
  let dt = Math.atan2((-py - uy) / ry, (-px - ux) / rx) - t1;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  const steps = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const s = dt / steps, h = (4 / 3) * Math.tan(s / 4);
  const at = (c: number, n: number): [number, number] => [cx + cos * rx * c - sin * ry * n, cy + sin * rx * c + cos * ry * n];
  return Array.from({ length: steps }, (_, i) => {
    const a = t1 + i * s, b = a + s;
    const p = at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a));
    const r = at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b));
    const e = i === steps - 1 ? ([x2, y2] as [number, number]) : at(Math.cos(b), Math.sin(b));
    return [...p, ...r, ...e] as [number, number, number, number, number, number];
  });
}

const write = (segs: Seg[]) => segs.map(([c, ...n]) => [c, ...(n as number[]).map(r2)].join(' ')).join(' ');
function turned(segs: Seg[], deg: number, cx: number, cy: number): Seg[] {
  if (!deg) return segs;
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  return segs.map(([k, ...n]) => {
    const v = n as number[];
    const o: number[] = [];
    for (let i = 0; i < v.length; i += 2) o.push(cx + (v[i] - cx) * c - (v[i + 1] - cy) * s, cy + (v[i] - cx) * s + (v[i + 1] - cy) * c);
    return [k, ...o] as unknown as Seg;
  });
}
const round = (...box: [x: number, y: number, w: number, h: number, r: number]) => {
  const [x, y, w, h, r] = box.map(r2);
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  return q ? `M${x + q} ${y}H${x + w - q}A${q} ${q} 0 0 1 ${x + w} ${y + q}V${y + h - q}A${q} ${q} 0 0 1 ${x + w - q} ${y + h}H${x + q}A${q} ${q} 0 0 1 ${x} ${y + h - q}V${y + q}A${q} ${q} 0 0 1 ${x + q} ${y}Z` : `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
};
/** Part of a ring, 0 = top, 1 = all the way round clockwise. */
function ring(cx: number, cy: number, r: number, from: number, to: number): string {
  const a = Math.max(0, Math.min(1, from)), b = Math.max(a, Math.min(1, to));
  const at = (v: number) => [cx + r * Math.sin(v * 2 * Math.PI), cy - r * Math.cos(v * 2 * Math.PI)].map((n) => n.toFixed(4)).join(' ');
  if (b - a >= 0.9999) return `M${at(a)}A${r} ${r} 0 0 1 ${at(a + 0.5)}A${r} ${r} 0 0 1 ${at(a)}Z`;
  return `M${at(a)}A${r} ${r} 0 ${b - a > 0.5 ? 1 : 0} 1 ${at(b)}`;
}

// ---- drawing ------------------------------------------------------------------------------------------------------

/** `strict`: an agent's design is checked: too much of it is refused. Without it (drawing an approved one again) what is
 *  over the limit is left out, so a list or a chart that grew never makes the widget disappear. */
export type Ctx = { data: Obj; images: Record<string, string>; now: number; strict?: boolean };
const INK: Ink = ['#09090b', '#fafafa'];
const MUTED: Ink = ['#52525b', '#a1a1aa'];
const LINE: Ink = ['#e4e4e7', '#3f3f46'];
const BLUE: Ink = ['#2563eb', '#60a5fa'];
const PAPER: Ink = ['#ffffff', '#18181b'];

/** Where a tap may go: a chat of the person, or a page of the app. Never a web address. */
export const LINKS = /^(?:chat:[A-Za-z0-9_-]{1,64}|todos|bots|chats|scheduled)$/;
function link(v: unknown, data: Obj): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string') return bad('open must be "chat:<id>", "chats", "todos", "bots" or "scheduled"');
  const to = fillText(v, data);
  if (LINKS.test(to)) return to;
  // An id that is not there yet (an empty list): no link. A constant that is wrong is the agent's mistake.
  return v.includes('{{') ? undefined : bad('open must be "chat:<id>", "chats", "todos", "bots" or "scheduled"');
}

/** The numbers of a series: plain numbers or readings `{value}`; a missing one is left out. */
const series = (v: unknown): number[] => (Array.isArray(v) ? v.map((p) => (isObj(p) ? p.value : p)).filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(-90) : []);

export function sceneOf(layout: Layout, size: Size, ctx: Ctx): Scene {
  const [W, H] = SIZES[size];
  const cmds: Cmd[] = [];
  const links: Link[] = [];
  let work = 0;
  const push = (c: Cmd) => {
    if (cmds.length < MAX_CMDS) cmds.push(c);
    else if (ctx.strict) bad(`a widget draws at most ${MAX_CMDS} parts`);
  };
  const shape = (segs: Seg[], o: Obj, data: Obj, what: string) => {
    const c: Cmd = { t: 'path', d: write(segs) };
    if (o.fill !== undefined) c.fill = paint(o.fill, `${what}.fill`, data);
    if (o.stroke !== undefined) { c.stroke = ink(o.stroke, `${what}.stroke`); c.sw = num(o.width, data, `${what}.width`, 1); }
    if (!c.fill && !c.stroke) bad(`${what} needs a fill or a stroke`);
    if (Array.isArray(o.dash)) c.dash = o.dash.slice(0, 4).map((n) => Math.max(0.1, num(n, data, `${what}.dash`)));
    if (o.round === true) c.round = true;
    if (o.accent === true) c.accent = true;
    push(c);
  };
  const draw = (items: unknown, data: Obj, dx: number, dy: number, depth: number, where: string) => {
    if (!Array.isArray(items)) bad(`${where} must be a list`);
    if (depth > 4) bad('groups are nested too deep');
    (items as unknown[]).forEach((o, i) => {
      // What is read counts too, not only what draws: nested lists of empty parts would take the server's time.
      if (++work > MAX_WORK) {
        if (ctx.strict) bad(`a widget has at most ${MAX_WORK} parts, every row of a list counted`);
        return;
      }
      const what = `${where}[${i}]`;
      if (!isObj(o)) return bad(`${what} must be an object`);
      const n = (k: string, or?: number) => num(o[k], data, `${what}.${k}`, or);
      const box = () => ({ x: r2(n('x', 0) + dx), y: r2(n('y', 0) + dy), w: r2(Math.max(0, n('w', W - n('x', 0)))), h: r2(Math.max(0, n('h', n('size', 14) * 1.3))) });
      const font = () => ({ size: Math.max(6, Math.min(200, n('size', 14))), weight: Math.max(100, Math.min(900, n('weight', 400))), font: (FONTS.includes(o.font as string) ? o.font : o.font === undefined ? 'sans' : bad(`${what}.font must be one of ${FONTS.join(', ')}`)) as Font, color: ink(o.color, `${what}.color`, INK), align: (['left', 'center', 'right'].includes(o.align as string) ? o.align : 'left') as Align });
      const accent = o.accent === true ? { accent: true as const } : {};
      let area: { x: number; y: number; w: number; h: number } | null = null;
      switch (o.type) {
        case 'text': {
          if (typeof o.text !== 'string') return bad(`${what}.text is missing`);
          area = box();
          const s = clipDots(fillText(o.text, data).trim(), 400);
          const rotate = n('rotate', 0);
          if (s) push({ t: 'text', ...area, s, ...font(), lines: Math.max(1, Math.min(12, Math.round(n('lines', 1)))), ...(rotate ? { rotate } : {}), ...accent });
          break;
        }
        case 'timer': {
          area = box();
          const raw = typeof o.to === 'string' ? (/^\{\{([^{}]+)\}\}$/.exec(o.to)?.[1] ?? null) : null;
          const v = raw ? lookup(data, raw) : o.to;
          const to = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN;
          if (Number.isFinite(to)) push({ t: 'timer', ...area, to, ...font(), ...accent });
          else if (!raw) bad(`${what}.to must be a time like "2027-01-02T18:00:00+01:00"`);
          break;
        }
        case 'rect':
          area = box();
          shape(turned(segments(round(area.x, area.y, area.w, area.h, n('r', 0))), n('rotate', 0), area.x + area.w / 2, area.y + area.h / 2), o, data, what);
          break;
        case 'circle': case 'arc': {
          const cx = n('cx') + dx, cy = n('cy') + dy, r = Math.max(0, n('r'));
          area = { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r };
          const from = o.type === 'arc' ? n('from', 0) : 0, to = o.type === 'arc' ? n('to', 1) : 1;
          if (r && to > from) shape(segments(ring(cx, cy, r, from, to)), o, data, what);
          break;
        }
        case 'line':
          shape(segments(`M${n('x1') + dx} ${n('y1') + dy}L${n('x2') + dx} ${n('y2') + dy}`), o, data, what);
          break;
        case 'path': {
          if (typeof o.d !== 'string') return bad(`${what}.d is missing`);
          const s = segments(o.d).map(([k, ...v]) => [k, ...(v as number[]).map((p, j) => p + (j % 2 ? dy : dx))] as unknown as Seg);
          shape(turned(s, n('rotate', 0), n('cx', W / 2) + dx, n('cy', H / 2) + dy), o, data, what);
          break;
        }
        case 'image': {
          area = box();
          const id = typeof o.image === 'string' && Object.hasOwn(ctx.images, o.image) ? ctx.images[o.image] : bad(`${what}.image names no picture of this widget`);
          push({ t: 'image', ...area, r: Math.max(0, n('r', 0)), id, alt: clipDots(fillText(typeof o.alt === 'string' ? o.alt : bad(`${what}.alt is missing: say what the picture shows, for VoiceOver and TalkBack`), data), 300) });
          break;
        }
        case 'chart':
          area = box();
          chart(o, data, area, what);
          break;
        case 'group':
          draw(o.items, data, dx + n('x', 0), dy + n('y', 0), depth + 1, `${what}.items`);
          if (o.w !== undefined && o.h !== undefined) area = box();
          break;
        case 'each': {
          if (typeof o.of !== 'string') return bad(`${what}.of is missing`);
          const list = lookup(data, o.of);
          const max = Math.max(1, Math.min(20, n('max', 5)));
          (Array.isArray(list) ? list.slice(0, max) : []).forEach((item, k) => {
            const row = { ...data, item: item as unknown, index: k + 1 };
            const ox = dx + n('x', 0) + k * n('dx', 0), oy = dy + n('y', 0) + k * n('dy', 0);
            draw(o.items, row, ox, oy, depth + 1, `${what}.items`);
            const to = link(o.open, row);
            if (to) links.push({ x: ox, y: oy, w: n('w', W - n('x', 0)), h: n('h', Math.abs(n('dy', 0)) || 20), to });
          });
          return;
        }
        case 'block':
          area = { x: n('x', 0) + dx, y: n('y', 0) + dy, w: n('w', W), h: n('h', H) };
          draw(block(o, area.w, area.h, what), data, area.x, area.y, depth + 1, what);
          break;
        default:
          return bad(`${what}.type must be text, timer, rect, circle, arc, line, path, image, chart, block, group or each`);
      }
      const to = link(o.open, data);
      if (to && area) links.push({ ...area, to });
    });
  };
  const chart = (o: Obj, data: Obj, b: { x: number; y: number; w: number; h: number }, what: string) => {
    if (typeof o.of !== 'string') return bad(`${what}.of is missing`);
    const v = series(lookup(data, o.of));
    // A value of the chart, not a place on the canvas: any size, and no line while it is not there.
    const at = typeof o.mark === 'string' ? lookup(data, /^\{\{([^{}]{1,120})\}\}$/.exec(o.mark.trim())?.[1] ?? '') : o.mark;
    const mark = typeof at === 'number' && Number.isFinite(at) ? at : null;
    const kind = o.kind ?? 'line';
    if (!['line', 'area', 'bars'].includes(kind as string)) return bad(`${what}.kind must be line, area or bars`);
    if (v.length < (kind === 'bars' ? 1 : 2)) return;
    const all = mark === null ? v : [...v, mark];
    // Bars start at zero; a line uses its own range so a change shows.
    const lo = kind === 'bars' ? Math.min(0, ...all) : Math.min(...all), hi = Math.max(...all, kind === 'bars' ? 0 : -Infinity);
    const Y = (n: number) => b.y + b.h - ((n - lo) / (hi - lo || 1)) * b.h;
    const color = ink(o.color, `${what}.color`, BLUE);
    if (kind === 'bars') {
      const step = b.w / v.length, w = Math.max(0.5, step * 0.78);
      const d = v.map((n, i) => !n ? '' : round(b.x + i * step, Math.min(Y(n), Y(0)), w, Math.max(0.5, Math.abs(Y(n) - Y(0))), Math.min(2, w / 3))).join('');
      if (d) push({ t: 'path', d: write(segments(d)), fill: { a: color }, accent: true });
    } else {
      const p = v.map((n, i) => [r2(b.x + (i / (v.length - 1)) * b.w), r2(Y(n))]);
      const d = p.reduce((s, q, i) => (i ? `${s}C${r2((p[i - 1][0] + q[0]) / 2)} ${p[i - 1][1]} ${r2((p[i - 1][0] + q[0]) / 2)} ${q[1]} ${q[0]} ${q[1]}` : `M${q[0]} ${q[1]}`), '');
      if (kind === 'area') push({ t: 'path', d: write(segments(`${d}V${b.y + b.h}H${b.x}Z`)), fill: o.fill === undefined ? { a: [`${color[0].slice(0, 7)}26`, `${color[1].slice(0, 7)}33`] } : paint(o.fill, `${what}.fill`, data) });
      push({ t: 'path', d: write(segments(d)), stroke: color, sw: num(o.width, data, `${what}.width`, 2), round: true, accent: true });
    }
    if (mark !== null) push({ t: 'path', d: write(segments(`M${b.x} ${Y(mark)}H${b.x + b.w}`)), stroke: MUTED, sw: 1, dash: [3, 3] });
  };
  draw(layout.items, ctx.data, 0, 0, 0, `sizes.${size}.items`);
  const label = clipDots((layout.label ? fillText(layout.label, ctx.data) : cmds.map((c) => (c.t === 'text' ? c.s : c.t === 'image' ? c.alt : '')).filter(Boolean).join(', ')).trim(), 300);
  const to = link(layout.open, ctx.data);
  return { w: W, h: H, bg: layout.bg === undefined ? { a: PAPER } : paint(layout.bg, `sizes.${size}.bg`, ctx.data), cmds, links: links.slice(0, 20), ...(to ? { to } : {}), label };
}

/** The ready-made blocks, as parts of the canvas: they fit their box and can be mixed with free drawing. */
function block(o: Obj, w: number, h: number, what: string): Obj[] {
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  const need = (k: string) => s(k) || bad(`${what}.${k} is missing`);
  const color = o.color, p = 14, iw = w - 2 * p;
  const tint = color === undefined ? {} : { color };
  const head: Obj[] = s('title') ? [{ type: 'text', x: p, y: p - 2, w: iw, h: 16, text: s('title'), size: 12, weight: 500, color: { light: MUTED[0], dark: MUTED[1] } }] : [];
  const top = head.length ? p + 20 : p;
  const note: Obj[] = s('note') ? [{ type: 'text', x: p, y: h - p - 30, w: iw, h: 30, lines: 2, text: s('note'), size: 12, color: { light: MUTED[0], dark: MUTED[1] } }] : [];
  switch (o.kind) {
    case 'number':
      return [...head, { type: 'text', x: p, y: top, w: iw, h: 54, text: need('value'), size: 42, weight: 600, accent: true, ...tint }, ...note];
    case 'text':
      return [...head, { type: 'text', x: p, y: top, w: iw, h: h - top - p, lines: Math.max(1, Math.floor((h - top - p) / 19)), text: need('value'), size: 15, ...tint }];
    case 'countdown':
      return [...head, { type: 'timer', x: p, y: top, w: iw, h: 46, to: o.to ?? bad(`${what}.to is missing`), size: 34, weight: 600, accent: true, ...tint }, ...note];
    case 'list': {
      const rows = Math.max(1, Math.floor((h - top - p + 6) / 24));
      const dot: Obj[] = o.dots === false ? [] : [{ type: 'circle', cx: 6, cy: 9, r: 5, stroke: { light: '#a1a1aa', dark: '#71717a' }, width: 1.5 }];
      return [...head, { type: 'each', of: need('of'), x: p, y: top, dy: 24, max: rows, w: iw, h: 24, ...(o.openRow ? { open: o.openRow } : {}), items: [...dot, { type: 'text', x: dot.length ? 18 : 0, y: 0, w: iw - (dot.length ? 18 : 0), h: 18, text: s('row') || '{{item.title}}', size: 13, ...tint }] }]; // i18n-ignore: a lookup, no text
    }
    case 'chart': {
      const v = s('value') ? [{ type: 'text', x: p, y: top - 4, w: iw, h: 28, text: s('value'), size: 21, weight: 600 }] : [];
      const y = top + (v.length ? 30 : 4);
      return [...head, ...v, { type: 'chart', of: need('of'), kind: o.chart ?? 'area', x: p, y, w: iw, h: h - y - p, ...tint, ...(o.mark === undefined ? {} : { mark: o.mark }) }];
    }
    case 'ring': {
      const r = Math.max(8, Math.min(iw, h - top - p) / 2 - 5), cx = w / 2, cy = top + (h - top - p) / 2;
      return [...head, { type: 'circle', cx, cy, r, stroke: { light: LINE[0], dark: LINE[1] }, width: 9 }, { type: 'arc', cx, cy, r, to: o.share ?? bad(`${what}.share is missing (0 to 1)`), stroke: color ?? { light: BLUE[0], dark: BLUE[1] }, width: 9, round: true, accent: true }, ...(s('value') ? [{ type: 'text', x: cx - r, y: cy - 13, w: 2 * r, h: 26, align: 'center', text: s('value'), size: 20, weight: 600 }] : [])];
    }
    default:
      return bad(`${what}.kind must be number, text, list, chart, ring or countdown`);
  }
}

// ---- a design -----------------------------------------------------------------------------------------------------

/** Checks the shape of a design from an agent; drawing it once (`scenesOf`) checks the rest. */
export function designOf(v: unknown): Design {
  if (!isObj(v) || !isObj(v.sizes)) return bad('a design needs sizes: {"small": {"items": [...]}}');
  if (JSON.stringify(v).length > MAX_DESIGN) bad('the design is bigger than 64 KB');
  const data: Record<string, Source> = {};
  for (const [name, s] of Object.entries(isObj(v.data) ? v.data : {})) {
    if (!/^[a-z][a-zA-Z0-9_]{0,30}$/.test(name) || name === 'item' || name === 'index') bad(`data name "${name}" is not allowed`);
    if (!isObj(s) || !KINDS.includes(s.kind as string)) return bad(`data.${name}.kind must be one of ${KINDS.join(', ')}`);
    const limit = typeof s.limit === 'number' ? { limit: Math.max(1, Math.min(20, Math.round(s.limit))) } : {};
    if (s.kind === 'goal') {
      if (typeof s.bot !== 'string') return bad(`data.${name}.bot must be the Bot's chat id`);
      data[name] = { kind: 'goal', bot: s.bot, ...(typeof s.goal === 'string' ? { goal: s.goal } : {}) };
    } else data[name] = s.kind === 'values' ? { kind: 'values' } : { kind: s.kind as 'todos' | 'routines' | 'chats', ...limit };
  }
  if (Object.keys(data).length > 8) bad('a widget reads at most 8 data sources');
  const sizes: Design['sizes'] = {};
  for (const [k, l] of Object.entries(v.sizes)) {
    if (!isSize(k)) return bad(`size "${k}" is not one of ${Object.keys(SIZES).join(', ')}`);
    if (!isObj(l) || !Array.isArray(l.items)) return bad(`sizes.${k}.items must be a list`);
    sizes[k] = { items: l.items, ...(l.bg === undefined ? {} : { bg: l.bg }), ...(typeof l.open === 'string' ? { open: l.open } : {}), ...(typeof l.label === 'string' ? { label: l.label } : {}) };
  }
  if (!Object.keys(sizes).some((k) => !LOCK_SIZES.includes(k as Size))) bad('a design needs small, medium or large');
  return { data, sizes };
}

export function scenesOf(design: Design, ctx: Ctx): Partial<Record<Size, Scene>> {
  return Object.fromEntries(Object.entries(design.sizes).map(([k, l]) => [k, sceneOf(l, k as Size, ctx)]));
}

/** What a design reads, as one key per source: an approval covers these and nothing else. */
export const sourceKeys = (d: Pick<Design, 'data'>): string[] => [...new Set(Object.values(d.data).map((s) => (s.kind === 'goal' ? `goal:${s.bot}:${s.goal ?? ''}` : s.kind)))].sort();
