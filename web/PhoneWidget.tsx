// The phone's home screen widgets on the web and in the desktop app (docs/phone-widgets.md): the preview on an agent's
// card and Settings › Widgets. It draws the same scenes as the phones (web/phonewidget.ts), each in its size's shape.
import { useEffect, useId, useState, type CSSProperties } from "react";
import { useAfterUndo } from "./useAfterUndo.ts";
import { api, type ShownWidget, type WidgetScenes } from "./api.ts";
import { Badge, Button, Empty, Segmented, Skeleton } from "./ui.tsx";
import { SetGroup, SetRow, SetSwitch, SetTitle } from "./Settings.tsx";
import { useConfirm } from "./ConfirmDialog.tsx";
import { useIsDark } from "./theme.ts";
import { useT } from "./i18n.ts";
import { isSize, LOCK_SIZES, SIZES, type Cmd, type Ink, type Paint, type Scene, type Size } from "./phonewidget.ts";
import "./css/phone-widgets.css";

const FONT = { sans: "ui-sans-serif, system-ui, sans-serif", serif: "ui-serif, Georgia, serif", rounded: "ui-rounded, system-ui, sans-serif", mono: "ui-monospace, Menlo, monospace" };
const NAME: Record<Size, string> = { small: "Small", medium: "Medium", large: "Large", circle: "Lock screen", bar: "Lock screen, wide" }; // i18n-ignore: tr keys, translated where they show

function countdown(to: number, now: number) {
  const s = Math.max(0, Math.floor((to - now) / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
function useSecond(on: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [on]);
  return now;
}

/** A scene's picture, loaded with the app's header and shown from memory. */
function Picture({ c, clip }: { c: Extract<Cmd, { t: "image" }>; clip: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "", gone = false;
    void api.phoneWidgetPicture(c.id).then((u) => (gone ? URL.revokeObjectURL(u) : setSrc((url = u))), () => {});
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [c.id]);
  return (
    <>
      <clipPath id={clip}>
        <rect x={c.x} y={c.y} width={c.w} height={c.h} rx={c.r} />
      </clipPath>
      {src && <image href={src} x={c.x} y={c.y} width={c.w} height={c.h} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />}
    </>
  );
}

export function WidgetScene({ scene, size }: { scene: Scene; size: Size }) {
  const dark = useIsDark();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const now = useSecond(scene.cmds.some((c) => c.t === "timer"));
  const lock = LOCK_SIZES.includes(size);
  // The lock screen has one colour: what is drawn there shows by its opacity alone.
  const ink = (i: Ink) => (lock ? "currentColor" : i[dark ? 1 : 0]);
  const defs: { id: string; p: Paint }[] = [];
  const paint = (p: Paint, id: string) => (p.b && !lock ? (defs.push({ id, p }), `url(#${id})`) : ink(p.a));
  const body = scene.cmds.map((c, i) => {
    const key = `${uid}-${i}`;
    if (c.t === "path") return <path key={key} d={c.d} fill={c.fill ? paint(c.fill, key) : "none"} stroke={c.stroke ? ink(c.stroke) : undefined} strokeWidth={c.sw} strokeDasharray={c.dash?.join(" ")} strokeLinecap={c.round ? "round" : "butt"} strokeLinejoin={c.round ? "round" : "miter"} />;
    if (c.t === "image") return <Picture key={key} c={c} clip={key} />;
    const style: CSSProperties = { color: ink(c.color), fontSize: c.size, fontWeight: c.weight, fontFamily: FONT[c.font], textAlign: c.align, WebkitLineClamp: c.t === "text" ? c.lines : 1, maxHeight: c.h, fontVariantNumeric: c.t === "timer" ? "tabular-nums" : undefined };
    return (
      <foreignObject key={key} x={c.x} y={c.y} width={c.w} height={c.h} transform={c.t === "text" && c.rotate ? `rotate(${c.rotate} ${c.x + c.w / 2} ${c.y + c.h / 2})` : undefined}>
        <div className="pw-text" style={style}>{c.t === "text" ? c.s : countdown(c.to, now)}</div>
      </foreignObject>
    );
  });
  const bg = lock ? undefined : paint(scene.bg, `${uid}-bg`);
  return (
    // design-lint: allow an agent's own drawing, the same scene the phone draws
    <svg className={`pw-scene pw-${size}`} viewBox={`0 0 ${scene.w} ${scene.h}`} role="img" aria-label={scene.label}>
      <defs>
        {defs.map(({ id, p }) => {
          // The angle is CSS's: 90 from left to right, 180 from top to bottom, over the shape's own box.
          const a = ((p.angle ?? 90) * Math.PI) / 180, x = Math.sin(a) / 2, y = -Math.cos(a) / 2;
          return (
            <linearGradient key={id} id={id} x1={0.5 - x} y1={0.5 - y} x2={0.5 + x} y2={0.5 + y}>
              <stop offset="0" stopColor={ink(p.a)} />
              <stop offset="1" stopColor={ink(p.b!)} />
            </linearGradient>
          );
        })}
      </defs>
      {bg && <rect width={scene.w} height={scene.h} fill={bg} />}
      {body}
    </svg>
  );
}

/** One widget in the sizes it has, with a switch between them. */
function Sizes({ scenes }: { scenes: WidgetScenes }) {
  const tr = useT();
  const sizes = Object.keys(SIZES).filter((s): s is Size => isSize(s) && !!scenes[s]);
  const [picked, setPicked] = useState<Size | null>(null);
  const size = picked && scenes[picked] ? picked : sizes[0];
  if (!size) return null;
  return (
    <div className="pw-sizes">
      <div className="pw-stage"><WidgetScene scene={scenes[size]!} size={size} /></div>
      {sizes.length > 1 && <Segmented label={tr("Widget size")} value={size} options={sizes.map((s) => ({ value: s, label: tr(NAME[s]) }))} onChange={setPicked} />}
    </div>
  );
}

/** The design on an agent's card: what would show on the phone, drawn with the person's own data. */
export function WidgetProposal({ id, version }: { id: string; version: number }) {
  const [scenes, setScenes] = useState<WidgetScenes | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    setScenes(null);
    setError("");
    api.phoneWidgetPreview(id, version).then((r) => !gone && setScenes(r.scenes), (e: Error) => !gone && setError(e.message));
    return () => {
      gone = true;
    };
  }, [id, version]);
  if (error) return <p className="hint">{error}</p>;
  return scenes ? <Sizes scenes={scenes} /> : <div className="pw-sizes"><div className="pw-stage"><Skeleton className="pw-skel" /></div></div>;
}

/** Settings › Widgets: the approved ones, what they look like now, and the person's own switches. */
export function PhoneWidgetsPage({ flash, onOpenTask }: { flash: (t: string) => void; onOpenTask: (id: string) => void }) {
  const tr = useT();
  const [list, setList] = useState<ShownWidget[] | null>(null);
  const [error, setError] = useState("");
  const [confirmUi, ask] = useConfirm();
  const load = () => void api.phoneWidgets().then((r) => (setList(r.widgets), setError("")), (e: Error) => setError(e.message));
  useAfterUndo("widgets", load);
  useEffect(() => {
    load();
    const i = setInterval(load, 60_000);
    return () => clearInterval(i);
  }, []);
  const change = (id: string, what: Parameters<typeof api.changePhoneWidget>[1]) => api.changePhoneWidget(id, what).then((r) => setList(r.widgets), (e: Error) => flash(e.message));
  const remove = async (w: ShownWidget) => {
    if (await ask({ title: tr("Remove “{name}”?", { name: w.name }), body: tr("It goes from every phone that shows it."), action: tr("Remove") })) void change(w.id, { remove: true });
  };
  return (
    <>
      <SetTitle title={tr("Widgets")} info={tr("For the home screen of your phone. Ask an agent in any chat to design one; it shows after you approve it.")} />
      {error && <p className="hint">{error}</p>}
      {!list && !error && <SetGroup title={tr("Your widgets")}><div className="pw-sizes"><div className="pw-stage"><Skeleton className="pw-skel" /></div></div></SetGroup>}
      {list?.length === 0 && <SetGroup title={tr("Your widgets")}><Empty title={tr("No widgets yet")}>{tr("Ask an agent in any chat to design one for your home screen.")}</Empty></SetGroup>}
      {list?.map((w) => (
        <SetGroup key={w.id} title={w.name} actions={w.mode === "living" ? <Badge>{tr("Changes over the day")}</Badge> : undefined}>
          <Sizes scenes={w.entries[0].scenes} />
          {w.lockSizes && <SetSwitch label={tr("Show on the iPhone’s lock screen")} tip={tr("Anyone who picks up the phone can read it there")} on={w.locked} onChange={(locked) => void change(w.id, { locked })} />}
          <SetRow label={tr("Design")}>
            <Button onClick={() => onOpenTask(w.task)}>{tr("Open its chat")}</Button>
            {w.canGoBack && <Button onClick={() => void change(w.id, { back: true })}>{tr("Use the design before")}</Button>}
            <Button onClick={() => void remove(w)}>{tr("Remove")}</Button>
          </SetRow>
        </SetGroup>
      ))}
      {confirmUi}
    </>
  );
}
