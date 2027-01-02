# Widgets for the phone's home screen

An agent designs a widget for the home screen of an iPhone, an iPad or an Android phone, and it shows after the person approved it. The agent has a free canvas; ready-made blocks and pictures are parts it can place on it.

## What the person sees

1. An agent puts a card up in its chat: the preview in every size, drawn with the person's own data, what it is for and what it reads. **Add widget** or **No thanks**.
2. Settings › Widgets (every app) lists the approved ones: the preview, Use the design before, Remove, its chat, and for a design with a lock screen size the switch for the iPhone's lock screen (off until they turn it on).
3. On the phone they put the Dreamshift widget on the home screen once and pick which one it shows.

A new design of an approved widget is a new card; the old design stays until the yes.

## Modes

- **Canvas** (default): one design. New values come in by themselves, a new design asks again.
- **Living**: approved by its data sources. Its agent then plans up to 24 scenes over the day without a card, only with exactly those sources; another source asks again.

## Format

`web/phonewidget.ts` checks a design and turns it, with its data, into **scenes** of four commands: `path`, `text`, `timer`, `image`. The phones know only these, so a new block or chart needs no app release, and nothing an agent wrote runs as code. The agent's side (sizes, items, blocks, sources) is described in the tool itself, `phone_widget` in `server/phonewidgettool.ts`.

- A path is a space-separated string of absolute `M L C Z`. A colour is `[light, dark]` as `#rrggbb` or `#rrggbbaa`. A gradient runs over the shape's own box, its angle as in CSS.
- Values go in by plain lookup (`{{todos.count}}`), never an expression.
- Links go to a chat or a page of the app, never to a web address.
- Phones skip a command they do not know.

## Data

Sources: `todos`, `chats`, `routines`, `goal` (a Bot's) and `values` (whatever the agent sends, for everything else). Always the widget's owner's own: never a teammate's, never an incognito chat's. Stored per person in `<data>/phone-widgets/` (`server/phonewidgets.ts`), with the last five designs.

Only the owner's own tap approves, goes back, removes or allows the lock screen; an agent gets 403 (`answerProposal` in `server/routes/tasks.ts`, `server/routes/phonewidgets.ts`).

## How it gets to the phone

The widget itself cannot reach the server over the Dreamshift network, so the app loads `GET /api/phone-widgets`, keeps it with its pictures on the phone and redraws. It does that when it opens, on a silent push (`server/phonewidgetpush.ts`: at most every 15 minutes, at once after the person's own change) and on the system's background refresh. A living widget's later scenes are already on the phone and change offline. Both systems decide how often a widget redraws, so it is fresh to about 15 to 60 minutes; only a `timer` counts by itself.

What is on the phone goes when its server goes. The iPhone keeps one server's widgets: sign-out, unpairing and a server switch clear them. Android keeps them per server, and each place on the home screen belongs to one: removing a server or pairing it again clears its widgets, switching does not.

On Android a countdown can run a little below zero until the phone draws the widget again.

A new design starts with the lock screen off again. A list or chart that grows over the limits is cut, never the whole widget.
