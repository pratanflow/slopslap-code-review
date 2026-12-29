/** What the recorded page shows next to the code under review. It runs in the browser. */
export interface Row {
  id: number;
  kind: string;
  label: string;
  start: number;
  end: number | null;
  error?: string;
}
export interface Check {
  label: string;
  expected: string;
  actual: string;
  isMet: boolean;
  /** When the part of the video that leads to this check starts. */
  startMs: number;
}
export interface StageState {
  title: string;
  rows: Row[];
  checks: Check[];
  isFinished: boolean;
}

export const WIDTH = 1280;
export const HEIGHT = 720;
const PANEL = 560;
/** Videos are often watched in a small frame. */
const ZOOM = 1.3;

/** The page. Its panel is in a shadow root, so that styles of the code under review do not change it. */
export const describePage = (browser: boolean) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Recording</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, 'Noto Sans', 'Noto Sans Thai', sans-serif; color: #18181b; background: #f4f4f5; overflow: hidden }
  /* The transform keeps fixed elements, such as a dialog, inside. */
  #app { position: absolute; inset: ${24 / ZOOM}px ${(PANEL + 48) / ZOOM}px ${24 / ZOOM}px ${24 / ZOOM}px; padding: 24px; overflow: auto; background: #fff; zoom: ${ZOOM};
    border-radius: 12px; box-shadow: 0 1px 4px #0002; transform: translateZ(0); ${browser ? '' : 'display: none'} }
  #app :where(button) { font: inherit; padding: 8px 18px; border: 0; border-radius: 8px; background: #2563eb; color: #fff; cursor: pointer }
  #app :where(button:disabled) { opacity: .45 }
  #app :where(input, select, textarea) { font: inherit; padding: 7px 10px; border: 1px solid #d4d4d8; border-radius: 8px }
</style>
<div id="app"></div><div id="panel" style="position:absolute;inset:24px 24px 24px ${browser ? WIDTH - PANEL - 24 : 24}px"></div><div id="pointer"></div></html>`;

/** Defines how the page draws a state. Serialized into the page, so it must not use anything from outside. */
export function setUpStage(): void {
  const root = document.getElementById('panel')!.attachShadow({ mode: 'closed' });
  const pointer = document.getElementById('pointer')!;
  pointer.style.cssText =
    'position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px;border-radius:50%;background:#f59e0b66;border:2px solid #b45309;pointer-events:none;z-index:2147483647;opacity:0';
  const make = (parent: Node, className: string, text = '') => {
    const element = document.createElement('div');
    element.className = className;
    // Never as HTML, because the texts come from the code under review.
    element.textContent = text;
    return parent.appendChild(element);
  };
  const STYLE = `
    :host { color: #18181b; font: 15px/1.4 system-ui, 'Noto Sans', 'Noto Sans Thai', sans-serif }
    .box { height: 100%; box-sizing: border-box; padding: 20px; display: flex; flex-direction: column; gap: 14px; background: #fff; border-radius: 12px; box-shadow: 0 1px 4px #0002 }
    .title { font-size: 19px; font-weight: 650; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden }
    .rows { flex: 1; overflow: hidden; display: flex; flex-direction: column; gap: 6px }
    .row { display: grid; grid-template-columns: 210px 1fr 76px; gap: 10px; align-items: center }
    .label { overflow-wrap: anywhere; max-height: 42px; overflow: hidden }
    .time { color: #71717a; font-size: 13px; text-align: right }
    .track { position: relative; height: 18px; background: #f4f4f5; border-radius: 5px }
    .bar { position: absolute; top: 0; height: 100%; min-width: 6px; border-radius: 5px; background: #a1a1aa }
    .request { background: #2563eb } .run { background: #7c3aed } .click { background: #f59e0b } .error { background: #dc2626 }
    .detail { grid-column: 1 / -1; color: #b91c1c; font-size: 13px; overflow-wrap: anywhere }
    .check { padding: 12px 16px; border-radius: 10px; border: 2px solid #16a34a; background: #f0fdf4 }
    .check.broken { border-color: #dc2626; background: #fef2f2 }
    .check .label { font-weight: 650 }
    .values { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 4px }
    .name { color: #52525b; font-size: 13px } .value { font-size: 20px; font-weight: 700; overflow-wrap: anywhere; max-height: 56px; overflow: hidden }
    .broken .actual { color: #b91c1c }`;

  function draw({ title, rows, checks }: StageState) {
    root.replaceChildren();
    root.appendChild(document.createElement('style')).textContent = STYLE;
    const box = make(root, 'box');
    make(box, 'title', title);
    // A check that shows the defect must stay visible. The controls of a video hide the lower part of the picture, so checks come first.
    for (const { label, expected, actual, isMet } of [...checks].sort((a, b) => Number(a.isMet) - Number(b.isMet)).slice(0, 3)) {
      const check = make(box, isMet ? 'check' : 'check broken');
      make(check, 'label', label);
      const values = make(check, 'values');
      for (const [name, value] of [['Expected', expected], ['Observed', actual]] as const) {
        const cell = make(values, '');
        make(cell, 'name', name);
        make(cell, `value ${name === 'Observed' ? 'actual' : ''}`, value);
      }
    }
    const list = make(box, 'rows');
    // Time counts from the first event, because rendering the page before it says nothing.
    const first = Math.min(...rows.map(({ start }) => start));
    const span = Math.max(500, ...rows.map(({ start, end }) => (end ?? start) - first));
    const shown = rows.slice(0, 14);
    for (const { kind, label, start, end, error } of shown) {
      const row = make(list, 'row');
      make(row, 'label', label);
      const bar = make(make(row, 'track'), `bar ${error ? 'error' : kind}`);
      bar.style.left = `${((start - first) / span) * 98}%`;
      bar.style.width = `${(((end ?? first + span) - start) / span) * 98}%`;
      make(row, 'time', end !== null && end > start ? `${end - start} ms` : `at ${start - first} ms`);
      if (error) make(row, 'detail', error);
    }
    if (rows.length > shown.length) make(list, 'time', `${rows.length - shown.length} more`);
  }
  const point = (x: number, y: number) => {
    pointer.style.transition = 'transform .35s ease-out, opacity .2s';
    pointer.style.transform = `translate(${x}px, ${y}px)`;
    pointer.style.opacity = '1';
  };
  const press = () =>
    pointer.animate([{ boxShadow: '0 0 0 0 #f59e0bcc' }, { boxShadow: '0 0 0 26px #f59e0b00' }], { duration: 350 });
  Object.assign(window, { __stage: { draw, point, press } });
}
