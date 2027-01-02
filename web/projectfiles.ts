import type { ProjectFile } from "./api.ts";

/** Keep the mounted list current on the server's existing settings notification. */
export function watchProjectFiles(target: EventTarget, read: () => Promise<ProjectFile[]>, loaded: (files: ProjectFile[]) => void, failed: () => void) {
  let version = 0;
  const reload = () => {
    const current = ++version;
    void read().then(
      (files) => { if (current === version) loaded(files); },
      () => { if (current === version) failed(); },
    );
  };
  target.addEventListener("taskdesk:settings", reload);
  reload();
  return () => {
    ++version;
    target.removeEventListener("taskdesk:settings", reload);
  };
}
