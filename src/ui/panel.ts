import { BUDGETS, type App, type TimeScale } from '../app';
import { MATERIALS, type Material } from '../physics/materials';
import { cssGradient, View, VIEWS } from '../renderer/colormap';
import { GRAVITY, SCENES, type GravityId } from '../scenes';
import { Tools, type SlingShape, type ToolId } from './tools';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

interface Option<V> {
  readonly value: V;
  readonly label: string;
  readonly key?: string;
  /** Names the swatch colour in the style sheet. */
  readonly swatch?: string;
}

/** A group of buttons where one is pressed. Returns a function that marks the current one. */
function choice<V extends string | number>(host: HTMLElement, options: readonly Option<V>[], pick: (v: V) => void): (v: V | null) => void {
  const buttons = options.map((o) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.value = String(o.value);
    if (o.swatch) {
      const s = document.createElement('i');
      s.className = `swatch ${o.swatch}`;
      b.append(s);
    }
    b.append(o.label);
    if (o.key) {
      const k = document.createElement('kbd');
      k.textContent = o.key;
      b.append(k);
      b.setAttribute('aria-keyshortcuts', o.key);
    }
    b.addEventListener('click', () => pick(o.value));
    host.append(b);
    return b;
  });
  return (v) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i]!.value === v)));
}

const TOOLS: readonly Option<ToolId>[] = [
  { value: 'paint', label: 'Paint', key: '1' },
  { value: 'sling', label: 'Sling', key: '2' },
  { value: 'vortex', label: 'Vortex', key: '3' },
  { value: 'blast', label: 'Blast', key: '4' },
  { value: 'wall', label: 'Wall', key: '5' },
];

const TOOL_HINTS: Record<ToolId, string> = {
  paint: 'Hold to pour material.',
  sling: 'Drag to aim, release to launch.',
  vortex: 'Hold to pull matter in.',
  blast: 'Click to set off a shockwave.',
  wall: 'Drag to draw a solid wall.',
};

const GRAVITY_IDS = Object.keys(GRAVITY) as GravityId[];

/** Connects the controls in index.html to the app. */
export function bindPanel(app: App, tools: Tools, canvas: HTMLCanvasElement): void {
  const markScene = choice(byId('scenes'), SCENES.map((s, i) => ({ value: i, label: s.name })), (i) => app.loadScene(i));
  const markTool = choice(byId('tools'), TOOLS, selectTool);
  const markPaint = choice<number>(
    byId('paint-options'),
    [
      ...MATERIALS.map((m, i) => ({ value: i, label: m.name, swatch: m.name.toLowerCase() })),
      { value: Tools.ERASER, label: 'Eraser', swatch: 'eraser' },
    ],
    (v) => {
      tools.paint = v as Material | typeof Tools.ERASER;
      refresh();
    },
  );
  const markSling = choice<SlingShape>(
    byId('sling-options'),
    [
      { value: 'snowball', label: 'Snowball', swatch: 'snow' },
      { value: 'jelly', label: 'Jelly block', swatch: 'jelly' },
      { value: 'water', label: 'Water bomb', swatch: 'water' },
    ],
    (v) => {
      tools.sling = v;
      refresh();
    },
  );
  const markWall = choice<string>(
    byId('wall-options'),
    [{ value: 'draw', label: 'Draw' }, { value: 'erase', label: 'Erase' }],
    (v) => {
      tools.wallErase = v === 'erase';
      refresh();
    },
  );
  const markView = choice<View>(
    byId('views'),
    VIEWS.map((v, i) => ({ value: i as View, label: v.label })),
    (v) => app.setView(v),
  );
  const markGravity = choice(byId('gravity'), GRAVITY_IDS.map((id) => ({ value: id, label: GRAVITY[id].label })), (id) => app.setGravity(id));
  const markSpeed = choice<number>(
    byId('speeds'),
    [{ value: 0.25, label: '0.25×' }, { value: 0.5, label: '0.5×' }, { value: 1, label: '1×' }],
    (v) => app.setTimeScale(v as TimeScale),
  );

  const pause = byId<HTMLButtonElement>('pause');
  const press = byId<HTMLButtonElement>('press');
  const wheel = byId<HTMLButtonElement>('wheel');
  const sticky = byId<HTMLButtonElement>('sticky');
  const budget = byId<HTMLSelectElement>('budget');
  const size = byId<HTMLInputElement>('size');
  const sizeField = byId('size-field');
  const legend = byId('legend');
  const notice = byId('notice');

  budget.append(new Option('Auto', 'auto'), ...BUDGETS.map((b) => new Option(b.toLocaleString('en'), String(b))));
  budget.addEventListener('change', () => app.setBudget(budget.value === 'auto' ? null : Number(budget.value)));
  size.addEventListener('input', () => (tools.size = Number(size.value)));

  const togglePause = () => app.setPaused(!app.paused);
  pause.addEventListener('click', togglePause);
  byId('step').addEventListener('click', () => app.step());
  press.addEventListener('click', () => app.togglePiston());
  wheel.addEventListener('click', () => app.toggleWheel());
  sticky.addEventListener('click', () => app.toggleStickyWalls());
  byId('reset').addEventListener('click', () => app.loadScene(app.sceneIndex));
  byId('clear').addEventListener('click', () => app.clear());
  byId('snapshot').addEventListener('click', savePicture);

  function selectTool(id: ToolId): void {
    tools.select(id);
    refresh();
  }

  function savePicture(): void {
    // The drawing buffer is only valid right after drawing, so render once more here.
    app.renderer.render(performance.now() / 1000);
    canvas.toBlob((blob) => {
      if (!blob) {
        showNotice('The browser could not create the picture.');
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `chronos-mpm-${SCENES[app.sceneIndex]!.id}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    }, 'image/png');
  }

  let noticeTimer = 0;
  function showNotice(message: string): void {
    if (notice.textContent !== message) notice.textContent = message;
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => (notice.textContent = ''), 3000);
  }
  tools.onNotice = showNotice;

  function refresh(): void {
    markScene(app.sceneIndex);
    byId('scene-hint').textContent = SCENES[app.sceneIndex]!.hint;
    markTool(tools.tool);
    byId('tool-hint').textContent = TOOL_HINTS[tools.tool];
    markPaint(tools.paint);
    markSling(tools.sling);
    markWall(tools.wallErase ? 'erase' : 'draw');
    byId('paint-options').hidden = tools.tool !== 'paint';
    byId('sling-options').hidden = tools.tool !== 'sling';
    byId('wall-options').hidden = tools.tool !== 'wall';
    sizeField.hidden = tools.tool === 'vortex' || tools.tool === 'blast';

    const view = app.renderer.view;
    markView(view);
    legend.hidden = view === View.Material;
    if (view !== View.Material) {
      byId('legend-bar').style.background = cssGradient(view);
      byId('legend-low').textContent = VIEWS[view]!.low;
      byId('legend-high').textContent = VIEWS[view]!.high;
    }
    markGravity(app.gravity);
    markSpeed(app.paused ? null : app.timeScale);
    pause.textContent = app.paused ? 'Play' : 'Pause';
    press.setAttribute('aria-pressed', String(app.sim.piston.enabled));
    wheel.setAttribute('aria-pressed', String(app.sim.wheel.enabled));
    sticky.setAttribute('aria-pressed', String(app.sim.stickyWalls));
    budget.options[0]!.text = app.autoBudget ? `Auto (${app.sim.budget.toLocaleString('en')})` : 'Auto';
  }
  app.onChange = refresh;

  const out = {
    particles: byId('t-particles'), substep: byId('t-substep'), stress: byId('t-stress'),
    energy: byId('t-energy'), speed: byId('t-speed'), fps: byId('t-fps'),
  };
  app.onTelemetry = () => {
    const t = app.telemetry;
    out.particles.textContent = `${t.particles.toLocaleString('en')} / ${t.budget.toLocaleString('en')}`;
    out.substep.textContent = `${t.substepMs.toFixed(2)} ms`;
    out.stress.textContent = `${t.maxVonMises.toFixed(0)} kPa`;
    out.energy.textContent = `${t.kineticEnergy.toFixed(1)} kJ`;
    out.speed.textContent = `${t.speed.toFixed(2)}×`;
    out.fps.textContent = t.fps.toFixed(0);
  };

  // A clicked button keeps the focus, and Space would press it again instead of pausing.
  document.addEventListener('click', (e) => {
    if (e.detail > 0 && e.target instanceof Element) e.target.closest('button')?.blur();
  });

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const target = e.target as HTMLElement;
    if (target instanceof HTMLSelectElement || target instanceof HTMLInputElement) return;
    const tool = TOOLS.find((t) => t.key === e.key);
    if (tool) selectTool(tool.value);
    else if (e.key === ' ' && !(target instanceof HTMLButtonElement)) togglePause();
    else if (e.key === '.') app.step();
    else if (e.key === 'r') app.loadScene(app.sceneIndex);
    else if (e.key === 'v') app.setView(((app.renderer.view + 1) % VIEWS.length) as View);
    else if (e.key === 'g') app.setGravity(GRAVITY_IDS[(GRAVITY_IDS.indexOf(app.gravity) + 1) % GRAVITY_IDS.length]!);
    else if (e.key === 'h') app.togglePiston();
    else return;
    e.preventDefault();
  });

  refresh();
}
