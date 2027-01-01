import { App } from './app';
import './style.css';
import { bindPanel } from './ui/panel';
import { Tools } from './ui/tools';

declare global {
  interface Window {
    /** The running app, for the browser console and the end-to-end tests. */
    chronos?: App;
  }
}

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const overlay = document.querySelector<HTMLCanvasElement>('#overlay')!;

try {
  const app = new App(canvas);
  const tools = new Tools(app, canvas, overlay);
  app.onFrame = (dt) => tools.frame(dt);
  bindPanel(app, tools, canvas);
  window.chronos = app;
  app.start();
} catch (error) {
  const failure = document.querySelector<HTMLElement>('#failure')!;
  failure.hidden = false;
  failure.querySelector('p')!.textContent = error instanceof Error ? error.message : String(error);
  throw error;
}
