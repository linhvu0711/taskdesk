// The agents' tool for home screen widgets (phonewidgets.ts, docs/phone-widgets.md).
import { z } from 'zod';
import type { ToolDef } from './tools.ts';
import { getTask } from './store.ts';
import { readMediaFor } from './routes/media.ts';
import { WidgetError } from '../web/phonewidget.ts';
import { ownWidgets, plan, postValues, propose, sweep } from './phonewidgets.ts';
import { refreshSoon } from './phonewidgetpush.ts';

const GUIDE = `A design is {"data": {<name>: source}, "sizes": {<size>: {"bg": paint, "open": link, "label": text, "items": [...]}}}.
Sizes (design points, drawn to scale): small 160x160, medium 340x160, large 340x356; iPhone lock screen circle 72x72 and bar 160x72 (one colour there; counts, no titles). Draw each size on its own; give at least small or medium.
Sources: {"kind":"todos"} -> {count, items:[{id,title,due}]}; {"kind":"chats"} -> {needs, working, items, workingItems}; {"kind":"routines"} -> {count, next:{title,at}, items}; {"kind":"goal","bot":"<chat id>","goal":"<id, optional>"} -> {name, unit, latest, target, onTarget, readings}; {"kind":"values"} -> whatever you send with action "values" (weather, a flight, a portfolio, anything).
Put a value into text with {{name.path}}, e.g. "{{todos.count}} left"; a number field takes "{{name.path}}" alone. No expressions.
Items: text {x,y,w,h,text,size,weight,font: sans|serif|rounded|mono,color,align,lines,rotate}; timer {x,y,w,h,to,size,...} (counts down by itself to a time); rect {x,y,w,h,r}; circle {cx,cy,r}; arc {cx,cy,r,from,to} (0 to 1 round the ring); line {x1,y1,x2,y2}; path {d} (any SVG path); image {x,y,w,h,r,image,alt}; chart {of,kind: line|area|bars,mark,x,y,w,h,color}; group {x,y,items}; each {of,max,dx,dy,x,y,open,items} (one copy per entry, as {{item.title}}).
Shapes take fill (a colour, or {"from","to","angle"}, angle as in CSS: 90 left to right, 180 top to bottom), stroke, width, dash, round. A colour is "#rrggbb" or {"light","dark"}. accent: true marks what keeps its colour when the iPhone tints widgets.
Blocks, ready-made and mixable with drawing: {"type":"block","kind":"number|text|list|chart|ring|countdown","title",...,"x","y","w","h"}: number/text {value, note}, list {of, row}, chart {of, chart, value, mark}, ring {share, value}, countdown {to}.
Pictures: make a PNG or JPEG yourself (any look, e.g. a page you screenshot) at 3 pixels per point under ~/ui-walkthroughs, name it in "pictures" and place it with an image item, full size or as one layer. Text in it does not grow or update by itself, so put changing text on top as text items.
open (on a size, an item or a row): "chat:<id>", "chats", "todos", "bots", "scheduled".
Choose what fits: drawing for most, a picture for illustration, blocks for plain lists and numbers, a living widget when what matters changes over the day. Make it beautiful and easy to read at a glance: one idea per widget, text at least 11, strong contrast in light and dark.`;

export function phoneWidgetTools(taskId: string, n: string): ToolDef[] {
  const say = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError: true } : {}) });
  return [
    {
      name: 'phone_widget',
      description: `Design a widget for the home screen of ${n}'s phone (iPhone, iPad, Android), not for the chat (that is \`widget\`). action "propose" puts a card up with the preview and what it reads; it shows only after ${n}'s own tap, so propose one only when ${n} asked or it clearly helps, one at a time, and never again after a no. "values" sends new values or pictures to an approved widget, without a card. "plan" gives an approved living widget its scenes for the day, without a card, using only the sources ${n} approved. Plan with the day in mind: what matters in the morning, before an appointment, in the evening; each plan replaces the one before, so send all scenes that are still to come. "list" shows this chat's widgets. Phones refresh about every 15 to 60 minutes: nothing that must be exact to the minute, except a timer item.\n${GUIDE}`,
      shape: {
        action: z.enum(['propose', 'values', 'plan', 'list']),
        id: z.string().optional().describe('The widget, for values, plan and a new design of an existing one'),
        name: z.string().optional().describe('propose: 1-4 words, as shown in the list on the phone'),
        why: z.string().optional().describe(`propose: one sentence to ${n}, what it is good for`),
        mode: z.enum(['canvas', 'living']).optional().describe('propose: living = you may change the design over the day after one approval of its sources'),
        design: z.record(z.string(), z.unknown()).optional().describe('propose: the design. For a living widget it is the first scene and names every source it may ever read'),
        values: z.record(z.string(), z.unknown()).optional(),
        pictures: z.record(z.string(), z.string()).optional().describe('name -> absolute path of a .png or .jpg'),
        scenes: z.array(z.object({ from: z.string().describe('ISO time with zone'), design: z.record(z.string(), z.unknown()) })).optional().describe('plan: what shows from when, up to 24; replaces the plan before'),
      },
      handler: async (a) => {
        const task = getTask(taskId);
        if (!task) return say('This chat is gone.', true);
        const read = (f: string) => readMediaFor(task.owner ?? null, f, 1_500_000);
        try {
          if (a.action === 'list') return say(JSON.stringify(ownWidgets(task)));
          if (a.action === 'propose') {
            const r = propose({ task, id: a.id, name: a.name ?? '', why: a.why, mode: a.mode, design: a.design, values: a.values, pictures: a.pictures, read });
            return say(`Shown to ${n} for approval as widget ${r.id}. End your turn; the answer comes as the next message.`);
          }
          if (!a.id) return say('id is missing (action "list" shows it).', true);
          const w = a.action === 'values' ? postValues(task, a.id, a.values ?? {}, a.pictures ?? {}, read) : plan(task, a.id, a.scenes ?? [], a.pictures ?? {}, read);
          refreshSoon(w.owner);
          return say(a.action === 'values' ? 'Saved. The phone shows it at its next refresh.' : `Saved: ${w.plan?.length ?? 0} scenes.`);
        } catch (e) {
          sweep(task.owner ?? null);
          if (e instanceof WidgetError) return say(`${e.message}. Nothing was changed.`, true);
          throw e;
        }
      },
    },
  ];
}
