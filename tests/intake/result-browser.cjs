// 真实 Dashboard 提交确认流程，业务及设备网络全部拦截到测试数据。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = process.env.CODEX_NODE_MODULES || '/Users/lcz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(runtime, 'playwright'));
const root = path.resolve(__dirname, '../..');
const output = path.join(__dirname, 'artifacts');

(async () => {
  const { createServer } = await import(pathToFileURL(root + '/node_modules/vite/dist/node/index.js'));
  const vue = (await import(pathToFileURL(root + '/node_modules/@vitejs/plugin-vue/dist/index.mjs'))).default;
  const fixture = [
    "import {createApp,h,ref,onMounted,nextTick} from 'vue';",
    "import {createPinia} from 'pinia';",
    "import {createRouter,createMemoryHistory} from 'vue-router';",
    "import Dashboard from '/src/views/Dashboard.vue';",
    "import ScreenScaler from '/src/layout/ScreenScaler.vue';",
    "import {useAuthStore} from '/src/stores/useAuthStore';",
    "import '/src/styles/global.scss'; import '/src/styles/fitted-screen.scss';",
    "const dashboard=ref(),pinia=createPinia();",
    "const app=createApp({setup(){onMounted(async()=>{await nextTick();window.fixture=dashboard.value.$.setupState});return()=>h(ScreenScaler,{},()=>h(Dashboard,{ref:dashboard}))}});",
    "app.use(pinia);app.use(createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]}));",
    "useAuthStore().user={username:'display-test',realName:'测试查验员',phone:'13800000001',role:1,groupId:1};app.mount('#app');",
  ].join('\n');
  const server = await createServer({
    configFile: false, root, plugins: [vue(), {
      name: 'result-screen-fixture',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url !== '/tests/result-screen/') return next();
          res.setHeader('Content-Type', 'text/html');
          res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div><script type="module" src="/result-screen-fixture.js"></script></body></html>');
        });
      },
      resolveId(id) { if (id === '/result-screen-fixture.js') return '\0result-screen-fixture'; },
      load(id) { if (id === '\0result-screen-fixture') return fixture; },
    }],
    resolve: { alias: { '@': root + '/src' } },
    define: { 'import.meta.env.VITE_USE_MOCK': '"true"' },
    server: { host: '127.0.0.1', port: 0 },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless: true,
    });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = [], submissions = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname !== '127.0.0.1' || url.pathname.startsWith('/socket.io') || url.pathname.startsWith('/mtx/')) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      let data = {};
      if (url.pathname === '/api/inspection/submit') {
        submissions.push(route.request().postDataJSON());
        data = { id: submissions.length };
      } else if (url.pathname.endsWith('/truck-types')) {
        data = [{ type_code: '16', type_name: '六型货车' }];
      } else if (url.pathname.endsWith('/container-types')) {
        data = [{ type_code: '4.3', type_name: '其他货车' }];
      } else if (url.pathname.endsWith('/no-pass-types')) {
        data = [{ code: '33', value: '车货总质量超限' }];
      } else if (url.pathname.includes('/dict/stations/')) {
        data = { station_name: url.pathname.endsWith('/entry') ? '测试入口站' : '测试出口站' };
      } else if (url.pathname.startsWith('/api/user/')) {
        const user = { username: 'display-test', real_name: '测试查验员', realName: '测试查验员', phone: '13800000001', role: 1, groupId: 1 };
        data = url.pathname.includes('/query') ? [user] : user;
      } else if (url.pathname.endsWith('/license/ai-crop')) {
        return route.fulfill({ status: 502, json: { code: 502, message: '测试保持原图' } });
      }
      return route.fulfill({ json: { code: 0, data } });
    });
    const base = 'http://127.0.0.1:' + server.httpServer.address().port;
    const open = async () => {
      await page.goto(base + '/tests/result-screen/');
      await page.waitForFunction(() => !!window.fixture);
      await page.evaluate(async () => {
        const photo = (label, color) => {
          const canvas = document.createElement('canvas');
          canvas.width = 640; canvas.height = 360;
          const context = canvas.getContext('2d');
          context.fillStyle = color; context.fillRect(0, 0, 640, 360);
          context.fillStyle = '#193b36'; context.font = '48px sans-serif';
          context.fillText(label, 60, 190);
          return canvas.toDataURL('image/jpeg');
        };
        const value = window.fixture;
        Object.assign(value.form, { plate: '鄂A12345', phone: '13800000000', truckType: '16', containerType: '4.3', goods: '白菜', goodsProductCode: 'test-goods', loadRate: '89.5', weight: '21000', size: '12000|2500|3800' });
        value.captureThumbs = { head: photo('车头', '#b9dfd1'), tail: photo('车尾', '#b0d2ed'), top: photo('车顶', '#cad9df'), passcode: photo('通行码', '#d6ddd6') };
        value.captureLists = { goods: [photo('货物照片', '#e9d6b1')], evidence: [] };
        value.bodyImageUrls = { body: photo('车身图像', '#c9d9c3'), top: '', side: '' };
        value.licensePaths = { license: photo('行驶证', '#d6dbec'), licenseGc: '', licenseStitched: '' };
        value.passcode = { valid: true, vehicleId: 'test-vehicle', vehicleDisplayId: '鄂A12345', vehicleColorName: '1', enStationId: 'entry', exStationId: 'exit', enWeight: '20000', exWeight: '21000', mediaTypeId: 1, transactionId: 'test-transaction', passId: 'test-pass', exTime: '2026-12-07 10:00:00', transPayTypeId: 1, fee: 10000, payFee: 2000, vehicleSignId: 0, provinceCount: 1 };
        await value.onConfirm();
      });
      await page.locator('.detail-dialog .form-box').waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll('.detail-dialog img')].every(image => image.complete && image.naturalWidth > 0));
    };
    fs.mkdirSync(output, { recursive: true });
    for (const status of [0, 1]) {
      if (status === 1) await page.setViewportSize({ width: 1280, height: 720 });
      await open();
      await page.locator('.result-select').selectOption(String(status));
      if (status === 1) await page.locator('.field-row:has(.tag-red) select').selectOption('33');
      await page.getByLabel('备注内容').fill(status === 1 ? '测试不合格备注' : '测试合格备注');
      await page.locator('.detail-dialog').screenshot({ path: path.join(output, 'submit-' + status + '.png') });
      await page.locator('.detail-dialog .btn-modify').evaluate(button => { button.click(); button.click(); });
      await page.waitForFunction(() => !window.fixture.showSubmitPreview);
      assert.equal(submissions.length, status + 1, '重复点击只能提交一次');
      const body = submissions[status];
      assert.equal(body.result_status, status);
      assert.equal(body.no_pass_type, status === 1 ? 33 : 0);
      assert.equal(body.history_record, status === 1 ? '测试不合格备注' : '测试合格备注');
      assert.match(body.display_result_image, /^data:image\/jpeg;base64,/);
      assert.ok(body.display_result_image.length > 10000 && body.display_result_image.length <= 2_000_000);
      const dimensions = await page.evaluate(async source => {
        const image = new Image(); image.src = source; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        const region = context.getImageData(image.width * 0.45, image.height * 0.55, image.width * 0.35, image.height * 0.4).data;
        let red = 0;
        for (let index = 0; index < region.length; index += 4) if (region[index] > 160 && region[index + 1] < 100 && region[index + 2] < 110) red++;
        return { width: image.width, height: image.height, red };
      }, body.display_result_image);
      assert.equal(dimensions.width, 1340);
      assert.ok(dimensions.height >= 960);
      assert.ok(dimensions.red > 1500, '结果截图应包含红色结果印章');
      fs.writeFileSync(path.join(output, 'result-' + status + '.jpg'), Buffer.from(body.display_result_image.split(',')[1], 'base64'));
      console.log('PASS result', status, dimensions);
    }
    await open();
    await page.locator('.detail-dialog img[alt="车头"]').evaluate(image => { image.src = '/missing-photo.png'; });
    await page.waitForFunction(() => { const image = document.querySelector('.detail-dialog img[alt="车头"]'); return image.complete && !image.naturalWidth; });
    await page.locator('.detail-dialog .btn-modify').click();
    await page.getByText('照片尚未加载完成，请稍后重试提交', { exact: true }).waitFor();
    assert.equal(submissions.length, 2, '截图失败应保留提交确认，供重试');
    assert.equal(await page.locator('.detail-dialog[aria-hidden=true]').count(), 0, '截图临时节点应已清理');
    assert.deepEqual(errors, []);
    console.log('PASS real Dashboard submit, pass/fail stamps, final decision and remarks, duplicate click protection, screenshot failure and cleanup.');
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
