---
paths:
  - "web/phonewidget.ts"
  - "web/PhoneWidget.tsx"
  - "server/phonewidgets.ts"
  - "server/phonewidgettool.ts"
  - "server/phonewidgetpush.ts"
  - "server/routes/phonewidgets.ts"
---

Widgets for the phone's home screen that agents design (docs/phone-widgets.md is the spec). `web/phonewidget.ts` turns a design into scenes of four commands (path, text, timer, image); the web and both phones draw only scenes, so a new block goes there and never into the apps. A new command type does need all three drawers, and older apps skip it.

- Nothing shows without the owner's own tap: an agent's approval, lock screen switch or removal is a 403. A living widget's plan may use only the sources its card named (`sourceKeys`).
- The data is the widget's owner's own only (`mine` in `server/phonewidgets.ts`), never an incognito chat's.
- The phones keep a copy (the widget cannot reach the server itself): the iPhone clears it on sign-out, unpairing and a server switch, Android per server when that one is removed or paired again.
- A design is read on the server's one thread: every pattern and loop over an agent's text needs a bound (`MAX_WORK`, the number length in `segments`).
- Tests: `server/phonewidget.test.ts` (the format), `server/phonewidgets.test.ts` (approval, living plans, people, pictures, the phone listener).
