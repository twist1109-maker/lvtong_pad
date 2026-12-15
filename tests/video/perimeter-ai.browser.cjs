// Real dialog + real multipart HTTP fixture. All physical networks are blocked.
const assert = require('node:assert/strict'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = process.env.CODEX_NODE_MODULES || path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || path.join(runtime, 'playwright'));
const root = path.resolve(__dirname, '../..');
(async () => {
 const { createServer } = await import(pathToFileURL(root + '/node_modules/vite/dist/node/index.js'));
 const vue = (await import(pathToFileURL(root + '/node_modules/@vitejs/plugin-vue/dist/index.mjs'))).default;
 let jpeg, mode='good', active=0, calls=0, auth=[];
 const streams=new Set();
 const source=`import {createApp,h,ref} from 'vue';import Dialog from '/src/components/SafeCameraDialog.vue';
 localStorage.setItem('lvtong_token','perimeter-fixture-token');const show=ref(true);
 window.reopen=()=>show.value=true;createApp({render:()=>show.value?h(Dialog,{onClose:()=>show.value=false}):null}).mount('#app');`;
 const server=await createServer({root,configFile:false,cacheDir:'node_modules/.vite-perimeter-test',
  resolve:{alias:{'@':root+'/src'}},plugins:[vue(),{name:'perimeter-fixture',
   resolveId(id){if(id==='/__perimeter.ts')return id},load(id){if(id==='/__perimeter.ts')return source},
   configureServer(s){s.middlewares.use((req,res,next)=>{
    if(req.url==='/__perimeter'){res.setHeader('Content-Type','text/html');return res.end('<div id="app"></div><script type="module" src="/__perimeter.ts"></script>')}
    if(req.url!=='/api/device/perimeter/left/stream')return next();
    calls++;auth.push(req.headers.authorization);
    if(mode==='error'||mode==='unauthorized'){res.statusCode=mode==='error'?503:401;return res.end('{}')}
    active++;streams.add(res);
    res.setHeader('Content-Type','multipart/x-mixed-replace; boundary="frame"');res.flushHeaders();
    const frame=()=>{if(mode!=='good')return;
     const header=Buffer.from('--frame\r\nContent-Type: image/jpeg\r\nContent-Length: '+jpeg.length+'\r\n\r\n');
     res.write(header.subarray(0,3));res.write(header.subarray(3));res.write(jpeg);res.write('\r\n');};
    frame();const timer=setInterval(frame,100);
    res.on('close',()=>{clearInterval(timer);active--;streams.delete(res)});
   })}}],server:{host:'127.0.0.1',port:0}});
 let browser;
 try {
  await server.listen();browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1280,height:800}}), errors=[], forbidden=[], whep=[];
  page.on('pageerror',e=>errors.push(e.message));
  jpeg=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=320;c.height=180;const x=c.getContext('2d');
   x.fillStyle='#0044aa';x.fillRect(0,0,320,180);x.strokeStyle='#ff0000';x.lineWidth=8;x.strokeRect(40,30,80,120);return c.toDataURL('image/jpeg').split(',')[1]}),'base64');
  await page.route('**/*',route=>{const u=new URL(route.request().url());
   if(u.hostname!=='127.0.0.1'){forbidden.push(u.hostname);return route.abort()}
   if(u.pathname.startsWith('/mtx/')){whep.push(u.pathname);return route.fulfill({status:503})}
   if(u.pathname.startsWith('/api/')&&u.pathname!=='/api/device/perimeter/left/stream'){forbidden.push(u.pathname);return route.abort()}
   return route.continue();
  });
  const waitActive=async count=>{const end=Date.now()+5000;while(active!==count){assert.ok(Date.now()<end,`active=${active}, expected=${count}`);await page.waitForTimeout(30)}};
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/__perimeter');
  const left=page.getByRole('region',{name:'周界左',exact:true});
  await page.waitForFunction(()=>document.querySelector('canvas')?.width===320);
  await page.waitForFunction(()=>!document.querySelector('canvas')?.parentElement.querySelector('.video-status'));
  assert.equal(await page.locator('video[aria-label="周界右视频"]').count(),1);
  const whepDeadline=Date.now()+12000;
  while(!whep.length){assert.ok(Date.now()<whepDeadline,'right WHEP did not start');await page.waitForTimeout(50)}
  assert.ok(whep.every(url=>url.startsWith('/mtx/cam7/')),'left must not request raw cam3');
  assert.equal(await page.locator('video[aria-label="周界左视频"]').count(),0);
  const pixel=await page.locator('canvas').evaluate(c=>Array.from(c.getContext('2d').getImageData(40,50,1,1).data));
  assert.ok(pixel[0]>180&&pixel[1]<80,'AI image overlay pixels are preserved');
  assert.ok(auth.every(value=>value==='Bearer perimeter-fixture-token'));
  await page.screenshot({path:process.env.PERIMETER_SCREENSHOT||path.join(root,'node_modules/.vite-perimeter-test/perimeter.png')});
  await waitActive(1);
  mode='silent';
  await page.waitForFunction(()=>document.querySelector('.video-status')?.textContent.includes('超时'),null,{timeout:11000});
  await waitActive(0);
  mode='good';
  const beforeRetry=calls;
  await page.waitForFunction(()=>!document.querySelector('canvas')?.parentElement.querySelector('.video-status'),null,{timeout:6000});
  assert.ok(calls>beforeRetry);await waitActive(1);
  await page.getByRole('button',{name:'关闭',exact:true}).click();await waitActive(0);
  const afterClose=calls;await page.waitForTimeout(3300);assert.equal(calls,afterClose,'no reconnect after unmount');
  mode='unauthorized';await page.evaluate(()=>window.reopen());
  await page.waitForFunction(()=>document.querySelector('.video-status')?.textContent.includes('登录已过期'));
  const afterUnauthorized=calls;await page.waitForTimeout(3300);assert.equal(calls,afterUnauthorized,'401 must not retry forever');
  assert.deepEqual(errors,[]);assert.deepEqual(forbidden,[]);
  console.log('PASS: AI JPEG rendering, auth, right WHEP unchanged, stale-frame timeout, reconnect, unmount cleanup, 401');
 } finally {for(const response of streams)response.destroy();await browser?.close();await server.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
