// Composition Conditioning Pad: la tavola da disegno dentro il nodo, anche nella vista classica, senza MaskEditor ne' salvataggi.
// Due livelli: paint (i colori, escono come sketch) e mask (la macchia del soggetto, esce come target). Ogni tratto
// finito riscrive il widget nascosto "drawing" (JSON con i due livelli in data URL), che va col workflow e col prompt.
import { app } from "../../scripts/app.js";

const ASPECTS = { "1:1": [1, 1], "3:2": [3, 2], "2:3": [2, 3], "4:3": [4, 3], "3:4": [3, 4], "16:9": [16, 9], "9:16": [9, 16] };
const LONG = 512; // ponytail: lo Shift stira lo schizzo alla misura del latent; 512 bastano per le macchie e tengono piccolo il workflow
// Toni spenti, da foto. Scuro quasi nero e neutro: con un marrone medio (#3a3632) una stanza buia veniva un quadro
// a olio su 14 prove su 14, con #1d1b19 e la luce bianca una foto (Krea 2 Turbo, 11/12/2026)
const SWATCHES = [
  ["#9db8d3", "sky"], ["#1f2a3c", "night"], ["#3d6680", "sea"], ["#5c7444", "green"], ["#2f3f2b", "forest"],
  ["#7b6249", "earth"], ["#cbb48e", "sand"], ["#8b8b87", "concrete"], ["#d2a183", "skin"], ["#8a5a40", "dark skin"],
  ["#a3312b", "red"], ["#d9823f", "sunset"], ["#f3d27a", "warm light"], ["#1d1b19", "dark"], ["#ece9e0", "light"],
];
const SHAPES = ["line", "circle", "ellipse", "rect"];
const MAX_UNDO = 50;
// ponytail: keep 24 strokes separately to bound canvas memory. Older strokes use Move's color selection.
const MAX_LAYERS = 24;

const sizeOf = (a) => {
  const [w, h] = ASPECTS[a];
  return w >= h ? [LONG, Math.round((LONG * h) / w)] : [Math.round((LONG * w) / h), LONG];
};
const loadImg = (src) => new Promise((ok) => {
  if (!src) return ok(null);
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = () => ok(null);
  i.src = src;
});
const copy = (c) => {
  const k = document.createElement("canvas");
  [k.width, k.height] = [c.width, c.height];
  k.getContext("2d", { willReadFrequently: true }).drawImage(c, 0, 0);
  return k;
};
const near = (p, W, H) => { // i 4 vicini del pixel p dentro la tavola
  const n = [];
  if (p % W) n.push(p - 1);
  if (p % W < W - 1) n.push(p + 1);
  if (p >= W) n.push(p - W);
  if (p < W * (H - 1)) n.push(p + W);
  return n;
};
const el = (tag, css, props = {}) => {
  const e = Object.assign(document.createElement(tag), props);
  e.style.cssText = css;
  return e;
};
const BTN = "padding:2px 6px;font:12px sans-serif;cursor:pointer;background:var(--comfy-input-bg);color:var(--input-text);border:1px solid var(--border-color);border-radius:4px";
// icone al posto delle scritte, cosi' nella barra non c'e' niente da tradurre. SVG e non caratteri Unicode: il secchio non
// c'e' fuori dalle emoji, e i simboli cambiano grandezza da un font all'altro
const LINE = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
const ICON = {
  mask: `<circle cx="8" cy="8" r="6.2" ${LINE}/><circle cx="8" cy="8" r="2.4"/>`,
  paint: `<path d="M14 2L8.5 7.5" ${LINE} stroke-width="2.4"/><path d="M7 8c-2 0-3.2 1.3-3.2 3 0 1.2-.8 2-2.3 2.5C5 15 8.8 13.5 8.8 10.5z"/>`,
  line: `<path d="M2.5 13.5l11-11" ${LINE} stroke-width="2"/>`,
  circle: `<circle cx="8" cy="8" r="6"/>`,
  ellipse: `<ellipse cx="8" cy="8" rx="7.5" ry="4.3"/>`,
  rect: `<rect x="1.5" y="3.5" width="13" height="9" rx="1"/>`,
  linear: `<path d="M1 2h3v12H1z"/><path opacity=".65" d="M5 2h3v12H5z"/><path opacity=".4" d="M9 2h3v12H9z"/><path opacity=".18" d="M13 2h2v12h-2z"/>`,
  radial: `<circle cx="8" cy="8" r="7.5" opacity=".2"/><circle cx="8" cy="8" r="5" opacity=".45"/><circle cx="8" cy="8" r="2.5"/>`,

  fill: `<path d="M7 2.5L1.5 8 6.5 13 12 7.5z" ${LINE}/><path d="M2.5 8h9L6.5 13z"/><path d="M13.5 9.5s-1.6 2.2-1.6 3.3a1.6 1.6 0 0 0 3.2 0c0-1.1-1.6-3.3-1.6-3.3z"/>`,
  move: `<path d="M8 .5l3 3H9V7h3.5V5l3 3-3 3V9H9v3.5h2l-3 3-3-3h2V9H3.5v2l-3-3 3-3v2H7V3.5H5z"/>`,
  rotate: `<path d="M13.5 7A5.6 5.6 0 1 0 12 12M13.5 2.5V7H9" ${LINE}/><circle cx="8" cy="8" r="1.4"/>`,
  remove: `<path d="m2 9 7-7 5 5-7 7H5l-3-3zM5 6l5 5M7 14h7" ${LINE}/><path d="M5 6l4-4 5 5-4 4z"/>`,
  undo: `<path d="M4 6h6a3.5 3.5 0 0 1 0 7H6" ${LINE}/><path d="M6.5 2.5L2.5 6l4 3.5z"/>`,
  flip: `<path d="M6.5 2.5v11H1.5z"/><path d="M9.5 2.5v11h5z" ${LINE} stroke-width="1.2"/>`,
  clear: `<path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.8 9.5h6.4l.8-9.5" ${LINE}/>`,
  grid: `<path d="M1.5 1.5h13v13h-13zM5.8 1.5v13M10.2 1.5v13M1.5 5.8h13M1.5 10.2h13" ${LINE} stroke-width="1.1"/>`,
};
const svg = (k) => `<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" style="display:block">${ICON[k]}</svg>`;

function makePad(node) {
  const data = node.widgets.find((w) => w.name === "drawing");
  data.hidden = true;
  const paint = document.createElement("canvas"), mask = document.createElement("canvas"), view = el("canvas", "flex:1;min-width:0;min-height:0;width:100%;height:100%;object-fit:contain;cursor:crosshair;touch-action:none");
  const pc = paint.getContext("2d", { willReadFrequently: true }), mc = mask.getContext("2d", { willReadFrequently: true }), vc = view.getContext("2d", { willReadFrequently: true });
  // Composite each stroke once so overlapping brush dabs keep the same opacity.
  const ink = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // Keep the editable mask larger than the output. Only its center reaches Shift.
  const visible = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  function sizeInk() {
    const source = st.target ? mask : paint;
    ink.canvas.width = source.width;
    ink.canvas.height = source.height;
    if (st.target) ink.translate(paint.width, paint.height);
  }
  function clearInk() {
    ink.save();
    ink.resetTransform();
    ink.clearRect(0, 0, ink.canvas.width, ink.canvas.height);
    ink.restore();
  }
  const st = { tool: "paint", target: false, color: SWATCHES[0][0], size: 40, aspect: "9:16", grid: true, undo: [], tok: 0, centers: [], hover: null };
  let layers = [], backdrop = null, selected = null;
  let brushOpacity = 100, lastChange = 0;
  let customPivot = null, pickingPivot = false;
  const isGradient = () => st.tool === "linear" || st.tool === "radial";
  const transforming = () => st.tool === "move" || st.tool === "rotate";

  // --- la barra
  const root = el("div", "display:flex;flex-direction:column;gap:4px;width:100%;height:100%;box-sizing:border-box;font:12px sans-serif;color:var(--input-text);user-select:none");
  const bar = el("div", "display:flex;flex-wrap:wrap;gap:3px;align-items:center");
  const add = (e) => (bar.append(e), e);
  const btn = (icon, title, onclick) => add(el("button", BTN + ";padding:2px 4px", { innerHTML: svg(icon), title, onclick }));
  const targetButton = btn("mask", "Target: toggle between drawing targets and painting the sketch. Touching marks merge.", () => {
    if (stroke) return;
    st.target = !st.target;
    sizeInk();
    if (isGradient()) st.tool = "paint";
    mark();
    render();
  });
  targetButton.style.cssText += ";display:flex;align-items:center;gap:3px";
  targetButton.append("Target");
  const tools = {};
  const mark = () => {
    targetButton.ariaPressed = String(st.target);
    targetButton.style.background = st.target ? "#a52b39" : "var(--comfy-input-bg)";
    targetButton.style.color = st.target ? "#fff" : "var(--input-text)";
    for (const b of [tools.linear, tools.radial]) {
      b.disabled = st.target;
      b.style.opacity = st.target ? ".4" : "1";
    }
    colors.style.display = st.target ? "none" : "flex";
    for (const [id, b] of Object.entries(tools)) {
      b.style.outline = id === st.tool ? "2px solid #4a9eff" : "";
      b.ariaPressed = String(id === st.tool);
    }
    scope.style.display = isGradient() ? "" : "none";
    brushLabel.style.display = ["paint", "line"].includes(st.tool) ? "flex" : "none";
    rotation.style.display = st.tool === "rotate" ? "flex" : "none";
    deleteHint.style.display = st.tool === "remove" ? "" : "none";
    opacityLabel.style.display = st.target || ["rotate", "remove"].includes(st.tool) ? "none" : "flex";
    targetCount.hidden = !st.target;
    ellipseHint.hidden = st.tool !== "ellipse";
    pickingPivot = false;
    updatePivot();
    selectLayer(null);
  };
  const tip = ". Right-click: erase. Alt+click: pick a color from the pad.";
  for (const [id, label, title] of [
    ["paint", "Paint", "Brush a target or paint the sketch"],
    ["line", "Line", "Drag a straight brush stroke. Shift snaps to 45° angles"],
    ["circle", "Circle", "Drag from the center to the edge of a filled circle"],
    ["ellipse", "Ellipse", "Drag from the center to set horizontal and vertical radii. Shift makes a circle"],
    ["rect", "Rectangle", "Drag from corner to corner. Shift makes a square"],
    ["fill", "Fill", "Fill a connected sketch area with color or mark it as a target"],
    ["linear", "Linear gradient", "Drag from the selected color to transparent. Shift snaps to 45° angles"],
    ["radial", "Radial gradient", "Drag from a colored center to a transparent edge"],
    ["move", "Move", "Drag a shape on the active layer. Shift locks the axis. Scroll over a sketch shape to adjust opacity"],
    ["rotate", "Rotate", "Drag around the center or choose Set pivot and click anywhere on the pad. Shift snaps to 15° steps"],
    ["remove", "Delete shape", "Click one shape to remove it with its Area shading. Undo restores it"],
  ]) tools[id] = btn(id, `${label}: ${title}${tip}`, () => { if (!stroke) { st.tool = id; mark(); render(); } });
  const setColor = (c) => { st.color = picker.value = c; if (st.tool === "remove") { st.tool = "paint"; mark(); } };
  const colors = add(el("span", "flex-basis:100%;display:flex;flex-wrap:wrap;gap:3px;align-items:center")); // una riga tutta loro
  const picker = el("input", "width:26px;height:22px;padding:0;border:none;background:none;cursor:pointer", { type: "color", value: st.color, title: "Any color", oninput: () => setColor(picker.value) });
  colors.append(picker, ...SWATCHES.map(([c, name]) => el("button", `width:18px;height:18px;padding:0;border:1px solid #0008;border-radius:3px;cursor:pointer;background:${c}`, { title: `${name} ${c}`, onclick: () => setColor(c) })));
  const targetCount = add(el("span", "flex-basis:100%;line-height:22px", { role: "status", textContent: "Draw one mark per person" }));
  const sizes = add(el("div", "display:flex;align-items:center;gap:12px;flex-basis:100%;min-height:22px;flex-wrap:wrap"));
  const brush = el("input", "width:82px", { type: "range", min: 4, max: 200, value: st.size, title: "Brush size", oninput: () => { st.size = +brush.value; render(); } });
  const brushLabel = el("label", "display:flex;align-items:center;gap:4px");
  brushLabel.append("Size", brush);
  const scope = el("select", BTN, { title: "Canvas covers the sketch. Area follows Fill from the starting point." });
  scope.append(new Option("Canvas", "canvas"), new Option("Area", "area"));
  const opacityLabel = el("label", "display:flex;align-items:center;gap:4px", { title: "Scroll to change opacity. Shift for 1% steps. Use Move to scroll over an existing shape." });
  const percentage = el("span", "min-width:34px;text-align:right;font-variant-numeric:tabular-nums");
  const opacity = el("input", "width:90px", { type: "range", min: 0, max: 100, value: 100, oninput: changeOpacity });
  opacityLabel.append("Opacity", opacity, percentage);
  const angleLabel = el("span", "min-width:85px;font-variant-numeric:tabular-nums", { textContent: "Rotate 0°" });
  const rotation = el("div", "align-items:center;gap:8px;flex-wrap:wrap");
  const pivotButton = el("button", BTN, { title: "Click here, then click a pivot on the pad. Shortcut: Ctrl+click", onclick: () => {
    pickingPivot = !pickingPivot;
    updatePivot();
  } });
  const resetPivot = el("button", BTN, { textContent: "Center", title: "Reset to each shape's center", onclick: () => {
    customPivot = null;
    pickingPivot = false;
    updatePivot();
    render();
  } });
  function updatePivot() {
    pivotButton.textContent = pickingPivot ? "Click on pad…" : "Set pivot";
    pivotButton.ariaPressed = String(pickingPivot);
    resetPivot.disabled = !customPivot && !pickingPivot;
    view.style.cursor = st.tool === "move" ? "move" : st.tool === "rotate" && !pickingPivot ? "grab" : "crosshair";
  }
  rotation.append(angleLabel, pivotButton, resetPivot);
  const deleteHint = el("span", "", { textContent: "Delete shape · Click a shape to remove it" });
  const ellipseHint = el("span", "", { textContent: "From center · Shift for circle" });
  sizes.append(brushLabel, scope, rotation, opacityLabel, deleteHint, ellipseHint);
  const sel = add(el("select", BTN, { title: "Pad proportions: the same as the image you generate", onchange: () => { setAspect(sel.value, true); commit(); } }));
  for (const a of Object.keys(ASPECTS)) sel.append(new Option(a, a));
  const grid = el("input", "margin:0 0 0 4px", { type: "checkbox", checked: st.grid, onchange: () => { st.grid = grid.checked; render(); } });
  add(el("label", "display:flex;align-items:center;gap:2px;cursor:pointer", { title: "Thirds: show the grid (not part of the drawing)" })).append(grid, el("span", "", { innerHTML: svg("grid") }));
  btn("undo", "Undo: one step back", undo);
  btn("flip", "Mirror: flip left and right, colors and subject", flip);
  const clearAll = btn("clear", "Clear layer: remove all targets with Target on, or clear the sketch with Target off", clear);
  clearAll.style.cssText += ";display:flex;align-items:center;gap:4px";
  clearAll.append("Clear layer");
  add(el("span", "opacity:.6;cursor:help;padding:0 4px;font-weight:bold", { textContent: "?", title: "Right-click: erase. Alt+click: pick a color from the pad. Drag or paste a photo onto the pad: it becomes the sketch." }));
  const stage = el("div", "flex:1;min-height:0;display:flex");
  stage.append(view);
  root.append(bar, stage);
  mark();

  // --- disegno
  const at = (e) => {
    const r = view.getBoundingClientRect(), s = Math.min(r.width / view.width, r.height / view.height);
    return [(e.clientX - r.left - (r.width - view.width * s) / 2) / s, (e.clientY - r.top - (r.height - view.height * s) / 2) / s];
  };
  const inside = ([x, y]) => x >= 0 && y >= 0 && x < paint.width && y < paint.height;
  function selectLayer(layer) {
    if (selected !== layer) lastChange = 0;
    selected = layer;
    opacity.disabled = st.target || (transforming() && !layer);
    opacityLabel.style.opacity = opacity.disabled ? ".45" : "1";
    opacity.value = layer ? layer.opacity : brushOpacity;
    percentage.textContent = opacity.value + "%";
  }
  function changeOpacity() {
    percentage.textContent = opacity.value + "%";
    if (!selected) {
      brushOpacity = opacity.valueAsNumber;
      return render();
    }
    selected.opacity = opacity.valueAsNumber;
    compose();
    const now = performance.now();
    commit(lastChange > 0 && now - lastChange < 450);
    lastChange = now;
  }
  const adjustOpacity = (e) => {
    if (st.target || st.tool === "remove" || e.ctrlKey || e.metaKey || !e.deltaY) return;
    if (e.currentTarget === view) {
      const p = at(e);
      if (!inside(p)) return;
      if (transforming()) {
        if (stroke) return;
        selectLayer(layerAt(p, e.deltaY > 0));
      }
    }
    if (opacity.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    opacity.valueAsNumber -= Math.sign(e.deltaY) * (e.shiftKey ? 1 : 5);
    changeOpacity();
  };
  for (const target of [view, opacityLabel]) target.addEventListener("wheel", adjustOpacity, { passive: false });
  const inkColor = () => st.target ? "#ff3030" : st.color;
  const dab = (a, b) => {
    ink.strokeStyle = ink.fillStyle = inkColor();
    ink.lineWidth = st.size;
    ink.lineCap = ink.lineJoin = "round";
    ink.beginPath();
    if (a === b) {
      ink.arc(a[0], a[1], st.size / 2, 0, 2 * Math.PI);
      ink.fill();
    } else {
      ink.moveTo(...a);
      ink.lineTo(...b);
      ink.stroke();
    }
  };
  // Linea, Cerchio e Rettangolo: a ogni movimento rimettono il livello com'era e ridisegnano la forma, cosi' si vede prima di lasciare
  const snap = ([x0, y0], [x, y]) => {
    const a = Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 4)) * (Math.PI / 4), d = Math.hypot(x - x0, y - y0);
    return [x0 + d * Math.cos(a), y0 + d * Math.sin(a)];
  };
  const matrixValues = m => [m.a, m.b, m.c, m.d, m.e, m.f];
  const mapPoint = (m, [x, y]) => {
    const point = m.transformPoint({ x, y });
    return [point.x, point.y];
  };
  function rotationCenter({ canvas, matrix, gradient, disc }) {
    if (disc) return mapPoint(new DOMMatrix(matrix), disc.center);
    const { width: w, height: h } = canvas;
    if (gradient) return gradient.radial ? mapPoint(new DOMMatrix(matrix), gradient.start) : [w / 2, h / 2];
    const d = canvas.getContext("2d").getImageData(0, 0, w, h).data;
    let left = w, top = h, right = 0, bottom = 0;
    for (let q = 0; q < w * h; q++) if (d[q * 4 + 3]) {
      const x = q % w, y = Math.floor(q / w);
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    }
    return mapPoint(new DOMMatrix(matrix), [(left + right) / 2, (top + bottom) / 2]);
  }
  const shape = (p, shift) => {
    const { start: s, ctx: c, pivot } = stroke;
    if (stroke.moving || stroke.piece) {
      let transform = new DOMMatrix();
      if (pivot) {
        const [x, y] = pivot;
        const angle = ([u, v]) => Math.atan2(v - y, u - x);
        let degrees = Math.hypot(s[0] - x, s[1] - y) < 8 ? p[0] - s[0] : (angle(p) - angle(s)) * 180 / Math.PI;
        if (shift) degrees = Math.round(degrees / 15) * 15;
        degrees = ((degrees % 360 + 540) % 360) - 180;
        angleLabel.textContent = "Rotate " + Math.round(degrees) + "°";
        stroke.moved = Math.abs(degrees) > .01;
        if (stroke.moved) transform.translateSelf(x, y).rotateSelf(degrees).translateSelf(-x, -y);
      } else {
        let [dx, dy] = [Math.round(p[0] - s[0]), Math.round(p[1] - s[1])];
        if (shift) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        stroke.moved = !!(dx || dy);
        transform.translateSelf(dx, dy);
      }
      if (stroke.moving) {
        for (const { layer, original } of stroke.moving) {
          layer.matrix = matrixValues(transform.multiply(original));
          if (layer.gradient || layer.disc) renderGeometry(layer);
        }
        compose();
      } else {
        mc.clearRect(0, 0, mask.width, mask.height);
        mc.drawImage(stroke.base, 0, 0);
        mc.save();
        mc.translate(paint.width, paint.height);
        mc.transform(...matrixValues(transform));
        mc.translate(-paint.width, -paint.height);
        mc.drawImage(stroke.piece, 0, 0);
        mc.restore();
        findTargets();
      }
      return;
    }
    let [w, h] = [p[0] - s[0], p[1] - s[1]];
    if (st.tool === "circle" || st.tool === "ellipse") {
      const circle = st.tool === "circle" || shift;
      const rx = circle ? Math.hypot(w, h) : Math.abs(w);
      stroke.disc = { center: s, rx, ry: circle ? rx : Math.abs(h), color: inkColor() };
      return renderGeometry({ canvas: c.canvas, disc: stroke.disc });
    }
    clearInk();
    if (st.tool === "line") return dab(s, shift ? snap(s, p) : p);
    if (shift) [w, h] = [Math.sign(w), Math.sign(h)].map((k) => k * Math.max(Math.abs(w), Math.abs(h)));
    c.fillStyle = inkColor();
    c.fillRect(s[0], s[1], w, h);
  };
  function previewGradient(p, shift) {
    const { start, area, radial } = stroke;
    const end = shift && !radial ? snap(start, p) : p;
    const radius = Math.hypot(end[0] - start[0], end[1] - start[1]);
    stroke.end = radius >= 2 ? end : null;
    ink.clearRect(0, 0, paint.width, paint.height);
    if (!stroke.end) return;
    fillInk(gradientStyle(ink, start, end, radial, st.color), area);
  }
  function gradientStyle(ctx, start, end, radial, color) {
    const radius = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const gradient = radial
      ? ctx.createRadialGradient(...start, 0, ...start, radius)
      : ctx.createLinearGradient(...start, ...end);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color + "00");
    return gradient;
  }
  // Repaint the full gradient from its endpoints. Translating a clipped bitmap leaves a seam.
  function renderGeometry({ canvas, gradient, disc, matrix }) {
    const ctx = canvas.getContext("2d");
    if (ctx === ink) clearInk();
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (disc) {
      // Rebuild the whole disc from its center and radii, including the off-pad arc.
      const { center, rx, ry, color, start, end, radial } = disc;
      ctx.save();
      if (matrix) ctx.transform(...matrix);
      ctx.fillStyle = start ? gradientStyle(ctx, start, end, radial, color) : color;
      ctx.beginPath();
      ctx.ellipse(...center, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      const { start, end, radial, color } = gradient;
      const m = new DOMMatrix(matrix);
      ctx.fillStyle = gradientStyle(ctx, mapPoint(m, start), mapPoint(m, end), radial, color);
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }
  function fillInk(style, area) {
    ink.save();
    if (area) {
      ink.putImageData(area, st.target ? paint.width : 0, st.target ? paint.height : 0);
      ink.globalCompositeOperation = "source-in";
    }
    ink.fillStyle = style;
    ink.fillRect(0, 0, paint.width, paint.height);
    ink.restore();
  }
  let stroke = null;
  view.addEventListener("contextmenu", (e) => e.preventDefault());
  view.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || stroke || (e.button !== 0 && e.button !== 2)) return;
    e.stopPropagation(); // niente preventDefault: il mouseup deve arrivare al registro delle modifiche del workflow
    const p = at(e);
    if (e.altKey) return pickColor(p);
    if (st.tool === "rotate" && (pickingPivot || e.ctrlKey || e.metaKey) && e.button === 0) {
      if (!inside(p)) return;
      customPivot = p;
      pickingPivot = false;
      updatePivot();
      return render();
    }
    const erase = e.button === 2 || st.tool === "remove";
    if (transforming() || st.tool === "remove") {
      if (!inside(p)) return;
      if (st.target) {
        selectLayer(null);
        const m = lift([p[0] + paint.width, p[1] + paint.height], mc);
        if (!m) return;
        if (erase) {
          mc.clearRect(0, 0, mask.width, mask.height);
          mc.drawImage(m.base, 0, 0);
          return commit();
        }
        stroke = { start: p, id: e.pointerId, ...m };
      } else {
        const layer = layerAt(p, true);
        selectLayer(layer);
        if (!layer) return;
        if (erase) {
          layers = layers.filter(l => l !== layer && (!layer.group || l.group !== layer.group));
          selectLayer(null);
          compose();
          return commit();
        }
        const group = layer.group ? layers.filter(l => l.group === layer.group) : [layer];
        const moving = group.map(layer => ({ layer, original: new DOMMatrix(layer.matrix) }));
        stroke = { start: p, id: e.pointerId, moving };
      }
      if (st.tool === "rotate") {
        stroke.pivot = customPivot ?? rotationCenter(stroke.piece ? { canvas: stroke.piece } : stroke.moving[0].layer);
        if (stroke.piece && !customPivot) {
          stroke.pivot[0] -= paint.width;
          stroke.pivot[1] -= paint.height;
        }
        angleLabel.textContent = "Rotate 0°";
        view.style.cursor = "grabbing";
      }
    } else {
      clearInk();
      if (!erase && (isGradient() || st.tool === "fill")) {
        if (!inside(p)) return;
        let area = null;
        if (scope.value === "area" || st.tool === "fill") {
          const { img, sel } = region(p);
          sel.forEach((inside, i) => { img.data[i * 4 + 3] = inside * 255; });
          area = img;
        }
        if (st.tool === "fill") {
          fillInk(inkColor(), area);
          return applyInk({ start: p, area });
        }
        stroke = { ctx: ink, start: p, area, gradient: true, radial: st.tool === "radial", id: e.pointerId };
      } else if (SHAPES.includes(st.tool)) {
        stroke = { ctx: ink, start: p, erase, id: e.pointerId };
      } else {
        stroke = { ctx: ink, last: p, erase, id: e.pointerId };
        dab(p, p);
      }
      if (st.target) stroke.preview = visible;
    }
    view.setPointerCapture(e.pointerId);
    render();
  });
  view.addEventListener("pointermove", (e) => {
    if (!e.isPrimary || (stroke && stroke.id !== e.pointerId)) return;
    st.hover = at(e);
    if (stroke?.gradient) previewGradient(st.hover, e.shiftKey);
    else if (stroke?.start) shape(st.hover, e.shiftKey);
    else if (stroke) {
      dab(stroke.last, st.hover);
      stroke.last = st.hover;
    }
    render();
  });
  const up = (e) => {
    if (!stroke || stroke.id !== e.pointerId) return;
    if (stroke.gradient && e.type === "pointerup") previewGradient(at(e), e.shiftKey);
    if (stroke.ctx === ink && stroke.start && !stroke.gradient && e.type === "pointerup") shape(at(e), e.shiftKey);
    if (stroke.moving || stroke.piece) shape(e.type === "pointerup" ? at(e) : stroke.start, e.shiftKey);
    if (stroke.pivot) view.style.cursor = "grab";
    const done = stroke;
    stroke = null;
    if (done.ctx === ink) {
      if (e.type !== "pointerup" || (done.gradient && !done.end) || (done.disc && (!done.disc.rx || !done.disc.ry))) return render();
      return applyInk(done);
    }
    if (done.moving || done.piece) {
      if (!done.moved) return render();
      for (const { layer } of done.moving || []) if (layer.gradient || layer.disc) layer.src = layer.canvas.toDataURL();
      lastChange = 0;
    }
    commit();
  };
  view.addEventListener("pointerup", up);
  view.addEventListener("pointercancel", up);
  view.addEventListener("lostpointercapture", up);
  view.addEventListener("pointerleave", () => { st.hover = null; render(); });

  function pickColor([x, y]) {
    const d = pc.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    if (d[3]) setColor("#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join(""));
  }

  // la zona di un colore sotto il punto, quella che prende il Secchio: sel 1 dentro, 0 fuori
  function region([x, y], ctx = pc) {
    [x, y] = [Math.floor(x), Math.floor(y)];
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    const img = ctx.getImageData(0, 0, W, H), d = img.data, i0 = (y * W + x) * 4, [r, g, b, a] = d.slice(i0, i0 + 4);
    if (ctx === mc && a < 128) return null;
    // ponytail: tolleranza fissa; i bordi sfumati dei tratti entrano nel riempimento (si mangia ~1 px del tratto)
    const same = a < 128 ? (i) => d[i + 3] < 200 : (i) => d[i + 3] >= 56 && Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) < 90;
    const seen = new Uint8Array(W * H), sel = new Uint8Array(W * H), stack = [y * W + x];
    while (stack.length) {
      const p = stack.pop();
      if (seen[p]) continue;
      seen[p] = 1;
      if (!same(p * 4)) continue;
      sel[p] = 1;
      stack.push(...near(p, W, H));
    }
    return { img, sel, empty: a < 128 };
  }

  function flatten() {
    layers = [];
    backdrop = null;
    selectLayer(null);
  }
  function drawLayer(ctx, layer) {
    ctx.save();
    ctx.globalAlpha = layer.opacity / 100;
    if (layer.erase) ctx.globalCompositeOperation = "destination-out";
    if (!layer.gradient && !layer.disc && layer.matrix) ctx.transform(...layer.matrix);
    ctx.drawImage(layer.canvas, 0, 0, paint.width, paint.height);
    ctx.restore();
  }
  function compose() {
    pc.clearRect(0, 0, paint.width, paint.height);
    drawLayer(pc, backdrop);
    for (const layer of layers) drawLayer(pc, layer);
  }
  function makeLayer(canvas, opacity = 100, erase = false) {
    return { canvas, opacity, erase, src: canvas.toDataURL() };
  }
  function applyInk({ erase = false, start, end, radial, area, disc }) {
    if (st.target) {
      mc.save();
      if (erase) mc.globalCompositeOperation = "destination-out";
      mc.drawImage(ink.canvas, 0, 0);
      mc.restore();
      return commit();
    }
    if (!brushOpacity) return render();
    backdrop ??= makeLayer(copy(paint));
    const layer = makeLayer(copy(ink.canvas), brushOpacity, erase);
    if (disc) layer.disc = disc;
    if (end && !area) layer.gradient = { start, end, radial, color: st.color };
    if (area) {
      const parent = layerAt(start);
      if (parent && !parent.gradient) {
        // Only attach a fill that follows this shape, never an arbitrary slice of the sky.
        const coverage = el("canvas", "", { width: paint.width, height: paint.height }).getContext("2d");
        drawLayer(coverage, { ...parent, opacity: 100 });
        const pixels = coverage.getImageData(0, 0, paint.width, paint.height).data;
        let covered = 0, total = 0;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] >= 128 && area.data[i]) covered++;
          if (pixels[i] >= 128 || area.data[i]) total++;
        }
        // ponytail: allow antialiasing at the boundary. Complex partial selections stay independent.
        if (covered > total * .95) {
          parent.group ??= 1 + Math.max(0, ...layers.map(l => l.group || 0));
          layer.group = parent.group;
          if (parent.disc) {
            const { center, rx, ry } = parent.disc;
            layer.disc = { center: [...center], rx, ry, color: st.color };
            layer.matrix = parent.matrix;
            if (end) {
              const inverse = new DOMMatrix(parent.matrix).inverse();
              Object.assign(layer.disc, { start: mapPoint(inverse, start), end: mapPoint(inverse, end), radial });
            }
          }
        }
      }
    }
    if (layer.disc) {
      renderGeometry(layer);
      layer.src = layer.canvas.toDataURL();
    }
    layers.push(layer);
    drawLayer(pc, layer);
    if (layers.length > MAX_LAYERS) mergeOldest();
    commit();
  }
  function mergeOldest() {
    drawLayer(backdrop.canvas.getContext("2d"), layers.shift());
    backdrop.src = backdrop.canvas.toDataURL();
  }
  function layerAt([x, y], extract = false) {
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i], c = layer.canvas;
      const [u, v] = layer.gradient || !layer.matrix ? [x, y] : mapPoint(new DOMMatrix(layer.matrix).inverse(), [x, y]);
      if (layer.disc) {
        const { center: [cx, cy], rx, ry } = layer.disc;
        if (Math.hypot((u - cx) / rx, (v - cy) / ry) <= 1) return layer.erase ? null : layer;
        continue;
      }
      const a = c.getContext("2d").getImageData(Math.floor(u), Math.floor(v), 1, 1).data[3];
      if (a) return layer.erase ? null : layer;
    }
    // Old workflows contain a flat sketch. Reconstruct the background like Move.
    if (!extract || !pc.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3]) return null;
    if (layers.length === MAX_LAYERS) mergeOldest();
    const patch = lift([x, y], backdrop ? backdrop.canvas.getContext("2d") : pc);
    if (!patch) return null;
    backdrop = makeLayer(patch.base);
    layers.unshift(makeLayer(patch.piece));
    return layers[0];
  }

  function lift(p, ctx) {
    const z = region(p, ctx);
    if (!z || z.empty) return null;
    const { img, sel } = z, d = img.data, W = img.width, H = img.height, piece = new ImageData(W, H);
    // Keep the soft edge of the subject. On a flat sketch, exclude the blended fringe from background samples.
    sel.forEach((s, q) => { if (!s && d[q * 4 + 3] && near(q, W, H).some(n => sel[n] === 1)) sel[q] = 2; });
    sel.forEach((s, q) => {
      if (!s) return;
      if (s === 1 || ctx === mc) piece.data.set(d.subarray(q * 4, q * 4 + 4), q * 4);
      d.fill(0, q * 4, q * 4 + 4);
    });
    if (ctx !== mc) {
      // ponytail: flat imports have no hidden pixels. Interpolate across the smoother axis.
      // This preserves simple ramps and horizons. Exact recovery requires the original layers.
      const cost = new Float32Array(W * H).fill(Infinity);
      function bridge(start, stride, count) {
        for (let i = 0; i < count;) {
          if (!sel[start + i * stride]) { i++; continue; }
          const first = i;
          while (i < count && sel[start + i * stride]) i++;
          if (first === 0 && i === count) continue;
          const a = 4 * (start + (first ? first - 1 : i) * stride);
          const b = i === count ? a : 4 * (start + i * stride);
          let diff = 0;
          for (let k = 0; k < 4; k++) diff += Math.abs(d[a + k] - d[b + k]);
          const score = first && i !== count ? diff : 1024;
          for (let j = first; j < i; j++) {
            const q = start + j * stride;
            if (cost[q] <= score) continue;
            cost[q] = score;
            const t = (j - first + 1) / (i - first + 1);
            for (let k = 0; k < 4; k++) d[q * 4 + k] = d[a + k] + (d[b + k] - d[a + k]) * t;
          }
        }
      }
      for (let y = 0; y < H; y++) bridge(y * W, 1, W);
      for (let x = 0; x < W; x++) bridge(x, W, H);
    }
    const canvas = (data) => { const k = el("canvas", ""); [k.width, k.height] = [W, H]; k.getContext("2d").putImageData(data, 0, 0); return k; };
    return { ctx, base: canvas(img), piece: canvas(piece) };
  }

  function render() {
    const W = view.width, H = view.height;
    vc.clearRect(0, 0, W, H);
    vc.drawImage(paint, 0, 0);
    const preview = stroke?.preview;
    if (preview) {
      preview.clearRect(0, 0, W, H);
      preview.drawImage(mask, -W, -H);
      preview.save();
      if (stroke.erase) preview.globalCompositeOperation = "destination-out";
      preview.drawImage(ink.canvas, -W, -H);
      preview.restore();
    } else if (stroke?.ctx === ink) drawLayer(vc, { canvas: ink.canvas, opacity: brushOpacity, erase: stroke.erase });
    vc.globalCompositeOperation = "destination-over";
    vc.fillStyle = "#808080";
    vc.fillRect(0, 0, W, H);
    vc.globalCompositeOperation = "source-over";
    vc.globalAlpha = 0.55;
    if (preview) vc.drawImage(preview.canvas, 0, 0);
    else vc.drawImage(mask, -W, -H);
    vc.globalAlpha = 1;
    const line = (pts, color, w) => {
      vc.strokeStyle = color;
      vc.lineWidth = w;
      vc.beginPath();
      for (const [a, b, c, d] of pts) { vc.moveTo(a, b); vc.lineTo(c, d); }
      vc.stroke();
    };
    if (st.grid) line([1, 2].flatMap((k) => [[(W * k) / 3, 0, (W * k) / 3, H], [0, (H * k) / 3, W, (H * k) / 3]]), "rgba(255,255,255,.45)", W / 400);
    const pivot = stroke?.pivot ?? (st.tool === "rotate" && customPivot);
    if (pivot) {
      const [x, y] = pivot;
      const guide = [[x - 8, y, x + 8, y], [x, y - 8, x, y + 8]];
      if (stroke?.pivot && st.hover) guide.push([x, y, ...st.hover]);
      line(guide, "#000b", 3);
      line(guide, customPivot ? "#ffda69" : "#fff", 1.5);
      if (customPivot) {
        vc.beginPath();
        vc.arc(x, y, 5, 0, Math.PI * 2);
        vc.stroke();
      }
    }
    if (stroke?.end) {
      const guide = [[...stroke.start, ...stroke.end]];
      line(guide, "#0009", 3);
      line(guide, "#fff", 1);
      for (const point of [stroke.start, stroke.end]) {
        vc.beginPath();
        vc.arc(...point, 4, 0, 2 * Math.PI);
        vc.fillStyle = "#222";
        vc.fill();
        vc.stroke();
      }
    }
    for (const [x, y] of st.centers) {
      line([[x - 9, y, x + 9, y], [x, y - 9, x, y + 9]], "#000", 4);
      line([[x - 8, y, x + 8, y], [x, y - 8, x, y + 8]], "#fff", 2);
    }
    if (st.hover && ["paint", "line"].includes(st.tool)) {
      for (const [c, w] of [["#000a", 3], ["#fffc", 1]]) {
        vc.strokeStyle = c;
        vc.lineWidth = w;
        vc.beginPath();
        vc.arc(...st.hover, st.size / 2, 0, 2 * Math.PI);
        vc.stroke();
      }
    }
  }

  // --- stato: ogni azione finita riscrive drawing; Annulla rimette il valore di prima
  function encode(c, ctx) {
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let any = false, full = true;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i]) any = true;
      if (d[i] < 255) full = false;
    }
    if (!any) return "";
    // una foto piena: JPEG, 5 volte piu' piccolo. Un disegno a macchie resta PNG, senza perdite (20 KB contro 15 di JPEG):
    // in JPEG a ogni Annulla le macchie prendevano un alone, e Sposta lasciava l'ombra della forma dove era (12/12/2026)
    const png = c.toDataURL("image/png"), jpg = full && !layers.length && c.toDataURL("image/jpeg", 0.92);
    return jpg && png.length > 3 * jpg.length ? jpg : png;
  }
  function findTargets() {
    const W = paint.width, H = paint.height, d = mc.getImageData(W, H, W, H).data;
    let touchesEdge = false;
    st.centers = [];
    // Same four neighbors and alpha threshold as Move and Shift.
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] < 56) continue;
      const stack = [(i - 3) / 4];
      let t = 0, sx = 0, sy = 0;
      while (stack.length) {
        const p = stack.pop(), a = d[p * 4 + 3];
        if (a < 56) continue;
        d[p * 4 + 3] = 0;
        t += a;
        const x = p % W, y = Math.floor(p / W);
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) touchesEdge = true;
        sx += a * x;
        sy += a * y;
        for (const q of near(p, W, H)) if (d[q * 4 + 3] >= 56) stack.push(q);
      }
      if (t >= 4 * 255) st.centers.push([sx / t + .5, sy / t + .5]);
    }
    const n = st.centers.length;
    targetCount.textContent = n ? n + (n === 1 ? " target" : " targets") + " · Keep marks separate" : "Draw one mark per person";
    return touchesEdge;
  }
  function commit(merge = false) {
    const W = paint.width, H = paint.height;
    visible.clearRect(0, 0, W, H);
    visible.drawImage(mask, -W, -H);
    const drawing = { aspect: st.aspect, paint: encode(paint, pc), mask: encode(visible.canvas, visible) };
    if (findTargets()) drawing.fullMask = mask.toDataURL();
    if (layers.length) {
      drawing.backdrop = backdrop.src;
      drawing.layers = layers.map(({ canvas, ...saved }) => saved);
    }
    const v = JSON.stringify(drawing);
    if (v !== data.value) {
      if (!merge) st.undo.push(data.value);
      if (st.undo.length > MAX_UNDO) st.undo.shift();
      data.value = v;
      node.setDirtyCanvas(true, true);
    }
    render();
  }
  async function load() {
    let d = {};
    try { d = JSON.parse(data.value || "{}"); } catch { d = {}; }
    const saved = Array.isArray(d?.layers) && d.layers.length <= MAX_LAYERS &&
      d.layers.every(l => Number.isInteger(l?.opacity) && l.opacity >= 0 && l.opacity <= 100 && typeof l.erase === "boolean")
      ? d.layers : [];
    const images = saved.length ? [d.backdrop, ...saved.map(l => l.src)] : [];
    const tok = ++st.tok;
    const [p, m, full, base, ...parts] = await Promise.all([d?.paint, d?.mask, d?.fullMask, ...images].map(src =>
      loadImg(typeof src === "string" && /^data:image\/(png|jpeg);base64,/.test(src) ? src : null)));
    if (tok !== st.tok) return;
    setAspect(Object.hasOwn(ASPECTS, d?.aspect) ? d.aspect : st.aspect, false);
    if (p) pc.drawImage(p, 0, 0, paint.width, paint.height);
    if (m) {
      if (full?.width === mask.width && full.height === mask.height) mc.drawImage(full, 0, 0);
      else mc.drawImage(m, paint.width, paint.height, paint.width, paint.height);
    }
    if (base && [base, ...parts].every(i => i?.width === paint.width && i.height === paint.height)) {
      backdrop = { canvas: copy(base), opacity: 100, src: d.backdrop };
      const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
      const validGradient = g => g && /^#[0-9a-f]{6}$/i.test(g.color) && typeof g.radial === "boolean" && point(g.start) && point(g.end);
      layers = saved.map(({ src, opacity, erase, x, y, matrix, group, gradient, disc }, i) => {
        const layer = { src, opacity, erase, canvas: copy(parts[i]) };
        if (Array.isArray(matrix) && matrix.length === 6 && matrix.every(Number.isFinite) &&
            Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) > 1e-8) layer.matrix = matrix;
        else if (Number.isSafeInteger(x) && Number.isSafeInteger(y)) layer.matrix = [1, 0, 0, 1, x, y];
        if (Number.isSafeInteger(group) && group > 0) layer.group = group;
        if (validGradient(gradient)) layer.gradient = gradient;
        else if (point(disc?.center) && [disc.rx, disc.ry].every(r => Number.isFinite(r) && r > 0) &&
          /^#[0-9a-f]{6}$/i.test(disc.color) && (!disc.start || validGradient(disc))) layer.disc = disc;
        return layer;
      });
      compose();
    }
    findTargets();
    render();
  }
  function setAspect(a, keep) {
    stroke = null;
    if (!keep) flatten();
    const [W, H] = sizeOf(a);
    if (customPivot) customPivot = [customPivot[0] * W / paint.width, customPivot[1] * H / paint.height];
    [visible.canvas.width, visible.canvas.height] = [W, H];
    st.aspect = sel.value = a;
    for (const [c, ctx] of [[paint, pc], [mask, mc]]) {
      const old = keep && copy(c);
      // ponytail: one pad on each side bounds memory. Larger excursions need vector storage.
      [c.width, c.height] = c === mask ? [3 * W, 3 * H] : [W, H];
      if (old) ctx.drawImage(old, 0, 0, c.width, c.height);
    }
    sizeInk();
    if (backdrop) {
      for (const layer of [backdrop, ...layers]) {
        const c = layer.canvas, old = copy(c);
        if (layer.matrix) {
          const scale = new DOMMatrix().scale(W / c.width, H / c.height);
          layer.matrix = matrixValues(scale.multiply(new DOMMatrix(layer.matrix)).multiply(scale.inverse()));
        }
        if (layer.disc) {
          layer.disc.rx *= W / c.width;
          layer.disc.ry *= H / c.height;
        }
        for (const point of geometryPoints(layer)) {
          point[0] *= W / c.width;
          point[1] *= H / c.height;
        }
        [c.width, c.height] = [W, H];
        if (layer.gradient || layer.disc) renderGeometry(layer);
        else c.getContext("2d").drawImage(old, 0, 0, W, H);
        layer.src = c.toDataURL();
      }
      compose();
    }
    [view.width, view.height] = [W, H];
  }
  function undo() {
    if (!st.undo.length) return;
    data.value = st.undo.pop();
    node.setDirtyCanvas(true, true);
    load();
  }
  function geometryPoints({ disc, gradient }) {
    const points = disc ? [disc.center] : [];
    const ramp = gradient || disc;
    if (ramp?.start) points.push(ramp.start, ramp.end);
    return points;
  }
  function flip() {
    if (customPivot) customPivot[0] = paint.width - customPivot[0];
    const parts = backdrop ? [backdrop, ...layers] : [];
    for (const c of [paint, mask, ...parts.map(l => l.canvas)]) {
      const ctx = c.getContext("2d");
      const k = copy(c);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.save();
      ctx.scale(-1, 1);
      ctx.drawImage(k, -c.width, 0);
      ctx.restore();
    }
    for (const layer of parts) {
      if (layer.matrix) {
        const mirror = new DOMMatrix([-1, 0, 0, 1, paint.width, 0]);
        layer.matrix = matrixValues(mirror.multiply(new DOMMatrix(layer.matrix)).multiply(mirror));
      }
      for (const point of geometryPoints(layer)) point[0] = paint.width - point[0];
      layer.src = layer.canvas.toDataURL();
    }
    commit();
  }
  function clear() {
    const c = st.target ? mask : paint;
    if (c === paint) flatten();
    c.getContext("2d").clearRect(0, 0, c.width, c.height);
    commit();
  }
  async function photo(file) {
    const url = URL.createObjectURL(file), i = await loadImg(url);
    URL.revokeObjectURL(url);
    if (!i) return;
    flatten();
    const r = i.width / i.height, off = (k) => Math.abs(Math.log(ASPECTS[k][0] / ASPECTS[k][1] / r));
    setAspect(Object.keys(ASPECTS).reduce((b, k) => (off(k) < off(b) ? k : b)), true); // le proporzioni piu' vicine alla foto
    const s = Math.max(paint.width / i.width, paint.height / i.height); // la foto copre tutta la tavola
    pc.clearRect(0, 0, paint.width, paint.height);
    pc.drawImage(i, (paint.width - i.width * s) / 2, (paint.height - i.height * s) / 2, i.width * s, i.height * s);
    commit();
  }
  const imageFile = (files) => [...(files ?? [])].find((f) => f.type.startsWith("image/"));
  node.pasteFile = (f) => f?.type?.startsWith("image/") && (photo(f), true);
  node.onDragOver = (e) => [...(e.dataTransfer?.items ?? [])].some((f) => f.kind === "file" && f.type.startsWith("image/"));
  node.onDragDrop = (e) => { const f = imageFile(e.dataTransfer?.files); if (f) photo(f); return !!f; };
  view.addEventListener("dragover", (e) => e.preventDefault());
  view.addEventListener("drop", (e) => {
    const f = imageFile(e.dataTransfer?.files);
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    photo(f);
  });

  node.addDOMWidget("pad", "rule_of_thirds_pad", root, { serialize: false, hideOnZoom: false, getMinHeight: () => 260 });
  setAspect(st.aspect, false);
  render();
  return { load };
}

app.registerExtension({
  name: "RuleOfThirds.Pad",
  beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== "RuleOfThirdsPad") return;
    const created = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = created?.apply(this, arguments);
      this.pad = makePad(this);
      this.setSize([Math.max(this.size[0], 380), Math.max(this.size[1], 620)]);
      return r;
    };
    const configure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const r = configure?.apply(this, arguments);
      this.pad?.load();
      return r;
    };
  },
});
