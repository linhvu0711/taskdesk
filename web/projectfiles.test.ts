import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProjectFile } from "./api.ts";
import { watchProjectFiles } from "./projectfiles.ts";

test("another tab's settings notification refreshes the project files at the ten-file limit", async () => {
  const events = new EventTarget();
  const full = Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, name: `notes-${i}.md` }));
  let stored = full;
  let visible: ProjectFile[] = [];
  const stop = watchProjectFiles(events, async () => stored, (files) => { visible = files; }, () => assert.fail("files should load"));
  try {
    await Promise.resolve();
    assert.deepEqual(visible, full);
    stored = full.slice(1);
    events.dispatchEvent(new Event("taskdesk:settings"));
    await Promise.resolve();
    assert.deepEqual(visible, stored);
    stored = full;
    events.dispatchEvent(new Event("taskdesk:settings"));
    await Promise.resolve();
    assert.deepEqual(visible, full);
  } finally {
    stop();
  }
});
