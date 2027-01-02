import { useRef } from "react";
import { showCamera } from "./camera.ts";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { IconButton } from "./ui.tsx";

/** The mobile device camera for a button of its own: put `input` on the page, call `open` from a tap. */
export function useCamera(add: (files: File[]) => void) {
  const input = useRef<HTMLInputElement>(null);
  return {
    show: showCamera(),
    open: () => input.current?.click(),
    input: <input ref={input} hidden type="file" accept="image/*" capture="environment" onChange={(e) => {
      const file = e.target.files?.[0];
      if (file) add([file]);
      e.target.value = "";
    }} />,
  };
}

/** Open the mobile device camera only after a tap; hidden in the desktop app and on computers. */
export function Camera({ add }: { add: (files: File[]) => void }) {
  const tr = useT();
  const camera = useCamera(add);
  if (!camera.show) return null;
  return <>
    <IconButton size="sm" label={tr("Take a photo")} tip={tr("Take a photo")} onClick={camera.open}>
      <I.camera />
    </IconButton>
    {camera.input}
  </>;
}
