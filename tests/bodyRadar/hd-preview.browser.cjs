// 本机真实Dashboard/影像组件验收；所有业务接口、图像与视频均拦截，不访问现场。
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = process.env.CODEX_NODE_MODULES || path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(runtime, 'playwright'));
const root = path.resolve(__dirname, '../..');
(async () => {
  const { createServer } = await import(pathToFileURL(root + '/node_modules/vite/dist/node/index.js'));
  const vue = (await import(pathToFileURL(root + '/node_modules/@vitejs/plugin-vue/dist/index.mjs'))).default;
  const source = `import {createApp,h,ref,onMounted,nextTick} from 'vue';
import {createPinia} from 'pinia';import {createRouter,createMemoryHistory} from 'vue-router';
import Dashboard from '/src/views/Dashboard.vue';import ScreenScaler from '/src/layout/ScreenScaler.vue';
import {useAuthStore} from '/src/stores/useAuthStore';
import {generateLevelsLut,generatePseudoColorLut,processImage} from '/src/utils/imageProcess.ts';
import {resolveCropPreview} from '/src/utils/cropPreview.ts';
import {setInspectionSessionId} from '/src/services/inspectionSessionContext.ts';
import '/src/styles/global.scss';import '/src/styles/fitted-screen.scss';
window.imageTools={generateLevelsLut,generatePseudoColorLut,processImage,resolveCropPreview,setInspectionSessionId};
const pinia=createPinia(),dashboard=ref();
const app=createApp({setup(){onMounted(async()=>{await nextTick();window.hdTest=dashboard.value.$.setupState;window.hdTest.manualFields={plate:true,truckType:true,containerType:true,loadRate:true}});return()=>h(ScreenScaler,{},()=>h(Dashboard,{ref:dashboard}))}});
app.use(pinia);app.use(createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]}));
useAuthStore().user={username:'hd-fixture',realName:'隔离测试',role:1};app.mount('#app');`;
  const server = await createServer({ configFile: false, root, cacheDir: 'node_modules/.vite-hd-preview', resolve: { alias: { '@': root + '/src' } },
    define: { 'import.meta.env.VITE_USE_MOCK': '"true"' },
    plugins: [vue(), { name: 'hd-fixture', resolveId(id) { if (id === '/__hd.ts') return id },
      load(id) { if (id === '/__hd.ts') return source }, configureServer(s) { s.middlewares.use((req, res, next) => {
        if (req.url !== '/__hd') return next(); res.setHeader('Content-Type', 'text/html');
        res.end('<html><body><div id="app"></div><script type="module" src="/__hd.ts"></script></body></html>');
      }) } }], server: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], cropRequests = [], unexpected = [];
    const until = async check => { const end = Date.now() + 15000; while (!check()) { if (Date.now() > end) throw new Error('timed out waiting for image request'); await new Promise(r => setTimeout(r, 20)) } };
    page.on('pageerror', e => errors.push(e.message));
    let original, thumbnail, cropImage, holdOriginal = false, holdCrop = false, originalSeen = false, cropSeen = false;
    let releaseOriginal, releaseCrop;
    const bodyUrl = '/api/images/session_assets/' + 'a'.repeat(64) + '.png';
    const xrayUrl = '/api/images/session_assets/' + 'b'.repeat(64) + '.png';
    await page.route('**/*', async route => {
      const u = new URL(route.request().url());
      if (u.hostname !== '127.0.0.1') { unexpected.push(u.hostname); return route.abort() }
      if (u.pathname.startsWith('/api/images/session_assets/')) {
        if (holdOriginal && u.pathname === xrayUrl) { originalSeen = true; await new Promise(r => { releaseOriginal = r }) }
        return route.fulfill({ contentType: 'image/png', body: original });
      }
      if (u.pathname.startsWith('/api/panel-images/preview/')) return route.fulfill({ contentType: 'image/png', body: thumbnail });
      if (u.pathname === '/api/panel-images/crop') {
        const body = route.request().postDataJSON(); cropRequests.push(body);
        const width = Math.ceil(Math.max(body.x1, body.x2) * 3200 / body.displayWidth) - Math.floor(Math.min(body.x1, body.x2) * 3200 / body.displayWidth);
        const height = Math.ceil(Math.max(body.y1, body.y2) * 800 / body.displayHeight) - Math.floor(Math.min(body.y1, body.y2) * 800 / body.displayHeight);
        cropImage = Buffer.from(await page.evaluate(({ width, height }) => window.makeImage(width, height), { width, height }), 'base64');
        if (holdCrop) { cropSeen = true; await new Promise(r => { releaseCrop = r }) }
        return route.fulfill({ json: { code: 0, data: { url: '/fixture/crop.png' } } });
      }
      if (u.pathname === '/fixture/crop.png') return route.fulfill({ contentType: 'image/png', body: cropImage });
      if (u.pathname.startsWith('/api/')) return route.fulfill({ json: { code: 0, data: u.pathname.includes('/plate/') ? { count: 0 } : [] } });
      if (u.pathname.startsWith('/mtx/')) return route.fulfill({ status: 503 });
      return route.continue();
    });
    await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/__hd');
    await page.waitForFunction(() => window.hdTest);
    const images = await page.evaluate(() => {
      window.makeImage = (width, height) => { const c = document.createElement('canvas'); c.width = width; c.height = height; const ctx = c.getContext('2d'); ctx.fillStyle = 'rgb(64,64,64)'; ctx.fillRect(0, 0, width, height); return c.toDataURL('image/png').split(',')[1] };
      return [window.makeImage(3200, 800), window.makeImage(1600, 400)];
    });
    [original, thumbnail] = images.map(s => Buffer.from(s, 'base64'));
    const sample = selector => page.locator(selector).evaluate(img => {
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
      return { size: [c.width, c.height], pixel: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) };
    });
    await page.evaluate(url => { window.hdTest.bodyImageUrls = { body: url, top: '', side: '' } }, bodyUrl);
    await page.waitForFunction(() => window.hdTest.bodyPcPanelRef?.ready);
    assert.deepEqual((await sample('.body-image')).size, [1600, 400]);
    await page.getByTitle('全屏预览车身高清影像').click();
    await page.waitForFunction(() => document.querySelector('.gallery-main img')?.naturalWidth === 3200);
    assert.deepEqual((await sample('.gallery-main img')).size, [3200, 800]);
    await page.getByRole('button', { name: '原始尺寸（1:1）', exact: true }).click();
    await page.waitForTimeout(180);
    const native = await page.locator('.gallery-main img').boundingBox();
    assert.equal(Math.round(native.width), 3200); assert.equal(Math.round(native.height), 800);
    const dragArea = await page.locator('.gallery-main').boundingBox();
    await page.mouse.move(dragArea.x + 400, dragArea.y + 300); await page.mouse.down();
    await page.mouse.move(dragArea.x + 500, dragArea.y + 340); await page.mouse.up();
    assert.match(await page.locator('.gallery-main img').getAttribute('style'), /translate\(100px, 40px\)/);
    await page.getByRole('button', { name: '适应窗口', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.evaluate(url => { window.hdTest.xrayImageUrls = { '200': url, '160': '', mosaic: '' } }, xrayUrl);
    await page.waitForFunction(url => window.hdTest.xrayBoxPanelRef?.ready && window.hdTest.xrayBoxPanelRef.getImageSnapshot().sourceTempUrl === url, xrayUrl);
    const initial = await page.evaluate(() => { const p = window.hdTest.xrayBoxPanelRef.getImageSnapshot(); return { options: p.processingOptions, expected: window.imageTools.generateLevelsLut(p.processingOptions.black, p.processingOptions.gamma, p.processingOptions.white)[64] } });
    holdOriginal = true;
    await page.getByTitle('全屏预览透视高清影像').click();
    await until(() => originalSeen);
    await page.evaluate(() => { window.hdTest.gammaKey = 'low' });
    releaseOriginal(); holdOriginal = false;
    await page.waitForFunction(() => document.querySelector('.gallery-main img')?.naturalWidth === 3200);
    const xray = await sample('.gallery-main img');
    assert.deepEqual(xray.size, [3200, 800]); assert.deepEqual(xray.pixel, Array(3).fill(initial.expected));
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.hdTest.xrayRenderOn = true });
    await page.waitForFunction(() => window.hdTest.xrayBoxPanelRef.getImageSnapshot().processingOptions?.pseudoColor);
    const beforeCrop = await page.evaluate(() => window.hdTest.xrayBoxPanelRef.getImageSnapshot());
    holdCrop = true;
    const fit = page.locator('.panel-left > .panel-card').nth(1).locator('.fit');
    const box = await fit.boundingBox(); assert.ok(box);
    await page.mouse.move(box.x + box.width * .2, box.y + box.height * .2); await page.mouse.down();
    await page.mouse.move(box.x + box.width * .5, box.y + box.height * .6, { steps: 4 }); await page.mouse.up();
    await until(() => cropSeen);
    await page.evaluate(() => { window.hdTest.xrayRenderOn = false; window.hdTest.gammaKey = 'high' });
    releaseCrop(); holdCrop = false;
    await page.waitForFunction(() => document.querySelector('.video-crop-preview')?.naturalWidth > 0);
    const crop = await sample('.video-crop-preview');
    const expected = await page.evaluate(options => {
      const gray = window.imageTools.generateLevelsLut(options.black, options.gamma, options.white)[64];
      return [...window.imageTools.generatePseudoColorLut().slice(gray * 3, gray * 3 + 3)];
    }, beforeCrop.processingOptions);
    assert.deepEqual(crop.pixel, expected);
    const request = cropRequests.at(-1);
    assert.equal(request.sourceUrl, xrayUrl); assert.equal(request.displayWidth, 1600); assert.equal(request.displayHeight, 400);
    assert.ok(crop.size[0] > Math.abs(request.x2 - request.x1));
    // 已显示的临时裁块本来带处理效果，原图过期回退时不得再套一次色阶。
    const fallback = await page.evaluate(async () => {
      const image = await window.imageTools.processImage('data:image/png;base64,' + window.makeImage(80, 20), { gamma: 2, white: 128 });
      return (await window.imageTools.resolveCropPreview({ x1: 0, y1: 0, x2: 80, y2: 20, sourceTempUrl: '/api/temp-images/expired', fallbackImage: image, processingOptions: { gamma: 2, white: 128 } }, async () => { throw new Error('expired') })) === image;
    });
    assert.equal(fallback, true);
    // 其他坐席重置/切换车辆时，迟到的高清读取不能在新会话弹出旧车影像。
    originalSeen = false; holdOriginal = true;
    await page.getByTitle('全屏预览透视高清影像').click();
    await until(() => originalSeen);
    await page.evaluate(() => window.imageTools.setInspectionSessionId('new-hd-fixture-session'));
    releaseOriginal(); holdOriginal = false;
    await page.waitForFunction(() => !window.hdTest.imagePreviewBusy);
    assert.equal(await page.locator('.gallery-main').count(), 0);
    assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
    console.log(JSON.stringify({ bodyOriginal: [3200, 800], nativeSize: true, nativePan: true, xrayOriginal: xray, selectedCrop: crop, frozenFrameOptions: true, expiryDoesNotDoubleProcess: true, oldSessionCannotReopenPreview: true, errors }));
  } finally { if (browser) await browser.close(); await server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 });
