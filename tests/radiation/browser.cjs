// Exercise the real dialog with isolated telemetry. No physical device is used.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../..');
const runtime = process.env.CODEX_NODE_MODULES
  || '/Users/lcz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = require(path.join(runtime, 'playwright'));

(async () => {
  const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')));
  const vue = (await import(pathToFileURL(path.join(root, 'node_modules/@vitejs/plugin-vue/dist/index.mjs')))).default;
  const fixture = [
    "import { createApp, h } from 'vue';",
    "import Dialog from '/src/components/RadiationDetectionDialog.vue';",
    "localStorage.setItem('lvtong_token', 'isolated-radiation-test');",
    "createApp({ render: () => h(Dialog) }).mount('#app');",
  ].join('\n');
  const server = await createServer({
    configFile: false,
    root,
    plugins: [vue(), {
      name: 'radiation-fixture',
      configureServer(host) {
        host.middlewares.use((req, res, next) => {
          if (req.url !== '/radiation-test/') return next();
          res.setHeader('Content-Type', 'text/html');
          res.end('<html><body><div id="app"></div><script type="module" src="/radiation-fixture.js"></script></body></html>');
        });
      },
      resolveId(id) { if (id === '/radiation-fixture.js') return '\0radiation-fixture'; },
      load(id) { if (id === '\0radiation-fixture') return fixture; },
    }],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  let browser;
  try {
    await server.listen();
    const base = 'http://127.0.0.1:' + server.httpServer.address().port;
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH
        || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless: true,
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let value = 0.06;
    let fresh = true;
    let offset = 45000;
    let hasReading = true;
    let disconnected = false;
    let phase = 'idle';
    let controls = 0;
    let polls = 0;
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname !== '127.0.0.1') return route.abort();
      if (url.pathname !== '/api/device/radiation-detection') return route.continue();
      if (request.method() !== 'GET') {
        controls++;
        return route.abort();
      }
      polls++;
      if (disconnected) return route.fulfill({ status: 503, json: { code: 503, message: 'offline' } });
      await route.fulfill({ json: { code: 0, data: {
        runId: 'isolated-run', revision: 10, active: phase === 'measuring', phase,
        startedAt: phase === 'idle' ? null : Date.now() - 60000,
        finishedAt: phase === 'completed' ? Date.now() - 54000 : null,
        samples: phase === 'idle' ? [] : [{ time: 1, value: 0.04 }], error: '',
        result: phase === 'completed' ? { value: 0.04, level: 'normal' } : null,
        stopAttempts: 1, bothSourcesOn: true, bothSourcesOff: true,
        elapsedSeconds: 6, durationSeconds: 6, threshold: 15, unit: 'μSv/h',
        latest: hasReading ? { value, receivedAt: Date.now() - offset, ageSeconds: fresh ? 0.1 : 5, fresh } : null,
        sources: [false, false], gateLowered: true,
      } } });
    });
    await page.goto(base + '/radiation-test/');
    const expectLive = async expected => {
      await page.waitForFunction(text => document.querySelector('.live b')?.textContent.trim() === text,
        expected + ' μSv/h', { timeout: 4000 });
    };
    await expectLive('0.06');
    for (offset of [0, -45000, 86400000]) {
      value += 0.01;
      await expectLive(Number(value.toFixed(3)).toString());
    }
    for (phase of ['measuring', 'completed']) {
      value += 0.01;
      await expectLive(Number(value.toFixed(3)).toString());
    }
    value = 0;
    await expectLive('0');
    fresh = false;
    await expectLive('—');
    fresh = true;
    value = 0.08;
    await expectLive('0.08');
    hasReading = false;
    await expectLive('—');
    hasReading = true;
    await expectLive('0.08');
    disconnected = true;
    await expectLive('—');
    disconnected = false;
    await expectLive('0.08');
    assert.match(await page.locator('.readings > div').first().textContent(), /0\.04/);
    assert.equal(controls, 0);
    assert.ok(polls > 8);
    assert.deepEqual(errors, []);
    console.log('Radiation live readings passed clock skew, same-revision updates, zero, stale, missing and reconnect cases.');
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
