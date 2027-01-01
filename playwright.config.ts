import { defineConfig } from '@playwright/test';

/** E2E_URL tests a deployed site. Without it, the built `dist/` is served and tested. */
const url = process.env.E2E_URL;
const gpu = process.platform === 'win32' && !process.env.GITHUB_ACTIONS;

export default defineConfig({
  testDir: 'e2e',
  // One page at a time: the tests measure frame rates.
  workers: 1,
  timeout: gpu ? 120_000 : 300_000,
  forbidOnly: !!process.env.GITHUB_ACTIONS,
  reporter: [['list']],
  use: {
    baseURL: url ?? 'http://127.0.0.1:4391/',
    // Software WebGL is limited by pixels, and simulated time slows down with the frame rate.
    viewport: gpu ? { width: 1600, height: 900 } : { width: 1000, height: 640 },
    trace: 'retain-on-failure',
    launchOptions: {
      args: gpu
        ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']
        : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  webServer: url ? undefined : { command: 'npm run preview', url: 'http://127.0.0.1:4391/', reuseExistingServer: !process.env.GITHUB_ACTIONS },
});
