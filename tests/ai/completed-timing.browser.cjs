// Real Dashboard; completed capture notifications, API and all images are local fixtures.
const assert = require('node:assert/strict'), path = require('node:path');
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
 import {useAuthStore} from '/src/stores/useAuthStore';import {setInspectionSessionId} from '/src/services/inspectionSessionContext';
 import '/src/styles/global.scss';import '/src/styles/fitted-screen.scss';
 const pinia=createPinia(),dashboard=ref();
 const app=createApp({setup(){onMounted(async()=>{await nextTick();window.aiTest=dashboard.value.$.setupState;
 window.newSession=id=>{window.aiTest.doReset();setInspectionSessionId(id);window.aiTest.intakeSession={sessionId:id,phase:'detecting',revision:1,booking:{},workflow:{},draft:{},lcdPhotos:[]}};
 });return()=>h(ScreenScaler,{},()=>h(Dashboard,{ref:dashboard}))}});
 app.use(pinia);app.use(createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]}));
 useAuthStore().user={username:'timing-fixture',realName:'隔离测试',role:1};app.mount('#app');`;
 const server = await createServer({ root, configFile:false, cacheDir:'node_modules/.vite-ai-timing',
  resolve:{alias:{'@':root+'/src'}}, define:{'import.meta.env.VITE_USE_MOCK':'"true"'},
  plugins:[vue(),{name:'timing-fixture',resolveId(id){if(id==='/__timing.ts')return id},load(id){if(id==='/__timing.ts')return source},
   configureServer(s){s.middlewares.use((req,res,next)=>{if(req.url!=='/__timing')return next();res.setHeader('Content-Type','text/html');res.end('<html><body><div id="app"></div><script type="module" src="/__timing.ts"></script></body></html>')})}}],
  server:{host:'127.0.0.1',port:0}});
 let browser, releaseTruck;
 try {
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}), errors=[], calls=[], forbidden=[];
  const waitHeld=async()=>{const end=Date.now()+15000;while(!releaseTruck){if(Date.now()>end)throw new Error('no pending truck inference');await page.waitForTimeout(20)}};
  page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE ERROR:',e.message)});
  page.on('console',message=>{if(message.type()==='error')console.error('BROWSER:',message.text())});
  page.on('requestfailed',r=>console.error('REQUEST FAILED:',r.url(),r.failure()?.errorText));
  let png, holdTruck=false, failLoad=false;
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname!=='127.0.0.1'){forbidden.push(u.hostname);console.error('BLOCKED:',route.request().url());return route.abort()}
   if(u.pathname.startsWith('/fixture/'))return route.fulfill({contentType:'image/png',body:png});
   if(u.pathname.endsWith('/ai-truck-real')){
    calls.push({kind:'truck',session:route.request().headers()['x-inspection-session'],body:route.request().postData()});
    if(holdTruck)await new Promise(r=>releaseTruck=r);
    return route.fulfill({json:{code:0,data:{wheel_count:2,vehicle_type:'',vehicle_container_type:'4.1'}}}).catch(()=>{});
   }
   if(u.pathname.endsWith('/ai-load-rate')){
    calls.push({kind:'load',session:route.request().headers()['x-inspection-session'],body:route.request().postData()});
    return route.fulfill({status:failLoad?502:200,json:failLoad?{code:502,message:'fixture failure'}:{code:0,data:{load_rate_pct:42,scheme:'scheme1_box'}}});
   }
   if(/^\/api\/(booking|device\/.*control)/.test(u.pathname)){forbidden.push(u.pathname);return route.abort()}
   if(u.pathname.includes('/dict/truck-types'))return route.fulfill({json:{code:0,data:[{type_code:'11',type_name:'一型'},{type_code:'12',type_name:'二型'},{type_code:'16',type_name:'六型'}]}});
   if(u.pathname.includes('/dict/container-types'))return route.fulfill({json:{code:0,data:[{type_code:'4.1',type_name:'厢式货车'}]}});
   if(u.pathname.startsWith('/api/'))return route.fulfill({json:{code:0,data:u.pathname.includes('/inspection/plate/')?{count:2,vehicle_type:'16',vehicle_container_type:'history-container'}:[]}});
   if(u.pathname.startsWith('/mtx/'))return route.fulfill({status:503});
   return route.continue();
  });
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/__timing');
  await page.waitForFunction(()=>window.newSession);
  png=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=100;c.height=30;return c.toDataURL('image/png').split(',')[1]}),'base64');
  await page.evaluate(()=>window.newSession('one'));
  for(let n=0;n<12;n++){
   await page.evaluate(n=>{const s=window.aiTest;s.bodyImageUrls={body:'/fixture/body-'+n+'.png',top:'',side:''};s.xrayImageUrls={'200':'/fixture/xray-'+n+'.png','160':'',mosaic:''}},n);
   await page.waitForTimeout(80);
  }
  assert.equal(calls.length,0);
  // X-ray finishes first: use ordinary strategy immediately, then recompute after box recognition.
  await page.evaluate(()=>{const s=window.aiTest;s.intakeSession={...s.intakeSession,revision:2,lcdPhotos:[{key:'transparent:1',url:s.xrayImageUrls['200']}]}});
  await page.waitForFunction(()=>window.aiTest.form.loadRate==='42');assert.equal(calls.length,1);
  assert.ok(calls[0].body.includes('普通货车'));
  await page.evaluate(()=>{const s=window.aiTest;s.intakeSession={...s.intakeSession,revision:3,lcdPhotos:[...s.intakeSession.lcdPhotos,{key:'body:1',url:s.bodyImageUrls.body}]}});
  await page.waitForFunction(()=>window.aiTest.form.containerType==='4.1'&&window.aiTest.form.loadRate==='42');
  await page.waitForFunction(()=>window.aiTest.aiContext.load?.strategy==='scheme1_box');
  assert.equal(calls.filter(c=>c.kind==='truck').length,1);assert.equal(calls.filter(c=>c.kind==='load').length,2);
  assert.ok(calls.every(c=>c.session==='one'));
  assert.ok(calls.filter(c=>c.kind==='load').at(-1).body.includes('厢式货车'));
  assert.equal(await page.evaluate(()=>window.aiTest.form.truckType),'');
  assert.match(await page.locator('.ai-truck-status').innerText(),/2轴.*待车牌/);
  // Scan after inference: recalculate from existing axles + latest plate; do not rerun image models.
  await page.evaluate(()=>window.aiTest.applyPasscode({valid:true,vehicleDisplayId:'鄂A12345',vehicleColorName:'0'}));
  await page.waitForFunction(()=>window.aiTest.form.truckType==='11');
  await page.waitForTimeout(200);assert.equal(calls.length,3);
  for(let n=0;n<4;n++)await page.evaluate(()=>{const s=window.aiTest;s.intakeSession={...s.intakeSession,revision:s.intakeSession.revision+1}});
  await page.waitForTimeout(200);assert.equal(calls.length,3);
  // A new mosaic supersedes 200kV, but must finish before triggering a new load calculation.
  await page.evaluate(()=>{window.aiTest.xrayImageUrls={...window.aiTest.xrayImageUrls,mosaic:'/fixture/mosaic.png'}});
  await page.waitForTimeout(200);assert.equal(calls.length,3);
  await page.evaluate(()=>{const s=window.aiTest;s.intakeSession={...s.intakeSession,lcdPhotos:[...s.intakeSession.lcdPhotos,{key:'transparent:3',url:'/fixture/mosaic.png'}]}});
  await page.waitForFunction(()=>window.aiTest.aiContext.load?.source==='/fixture/mosaic.png');
  assert.equal(calls.filter(c=>c.kind==='load').length,3);
  // In-flight inference must preserve explicit manual choices.
  holdTruck=true;
  await page.evaluate(()=>{window.newSession('two');const s=window.aiTest;s.bodyImageUrls={body:'/fixture/body-manual.png',top:'',side:''};s.xrayImageUrls={'200':'/fixture/xray-manual.png','160':'',mosaic:''};s.intakeSession={...s.intakeSession,lcdPhotos:[{key:'body:1',url:s.bodyImageUrls.body},{key:'transparent:1',url:s.xrayImageUrls['200']}]}});
  await page.waitForFunction(()=>window.aiTest.aiTruckRealBusy);
  await waitHeld();
  await page.evaluate(()=>window.aiTest.applyPasscode({valid:true,vehicleDisplayId:'鄂A12345',vehicleColorName:'0'}));
  await page.waitForFunction(()=>window.aiTest.form.historyCount==='2');
  assert.deepEqual(await page.evaluate(()=>[window.aiTest.form.truckType,window.aiTest.form.containerType]),['','']);
  await page.evaluate(()=>{const s=window.aiTest;for(const key of ['truckType','containerType','loadRate'])s.manualField(key);s.form.truckType='16';s.form.containerType='manual';s.form.loadRate='88'});
  releaseTruck();releaseTruck=undefined;holdTruck=false;
  await page.waitForFunction(()=>!window.aiTest.aiTruckRealBusy);
  assert.deepEqual(await page.evaluate(()=>[window.aiTest.form.truckType,window.aiTest.form.containerType,window.aiTest.form.loadRate]),['16','manual','88']);
  // A response for an old session cannot populate the new vehicle.
  holdTruck=true;
  await page.evaluate(()=>{window.newSession('old');const s=window.aiTest;s.bodyImageUrls={body:'/fixture/old.png',top:'',side:''};s.intakeSession={...s.intakeSession,lcdPhotos:[{key:'body:1',url:s.bodyImageUrls.body}]}});
  await waitHeld();
  await page.evaluate(()=>window.newSession('next'));
  releaseTruck();releaseTruck=undefined;holdTruck=false;
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(()=>[window.aiTest.form.truckType,window.aiTest.form.containerType,window.aiTest.form.loadRate]),['','','']);
  // QR may arrive before any capture; history must not prevent this vehicle's later AI results.
  await page.evaluate(()=>{window.newSession('early-qr');window.aiTest.applyPasscode({valid:true,vehicleDisplayId:'鄂A12345',vehicleColorName:'0'})});
  await page.waitForFunction(()=>window.aiTest.form.historyCount==='2');
  assert.deepEqual(await page.evaluate(()=>[window.aiTest.form.truckType,window.aiTest.form.containerType]),['','']);
  await page.evaluate(()=>{const s=window.aiTest;s.bodyImageUrls={body:'/fixture/early-body.png',top:'',side:''};s.xrayImageUrls={'200':'/fixture/early-xray.png','160':'',mosaic:''};s.intakeSession={...s.intakeSession,lcdPhotos:[{key:'body:1',url:s.bodyImageUrls.body},{key:'transparent:1',url:s.xrayImageUrls['200']}]}});
  await page.waitForFunction(()=>window.aiTest.form.truckType==='11'&&window.aiTest.form.containerType==='4.1'&&window.aiTest.form.loadRate==='42');
  assert.deepEqual(errors,[]);assert.deepEqual(forbidden,[]);
  console.log(JSON.stringify({progressiveFramesDoNotInfer:true,xrayFirstUsesOrdinaryStrategy:true,truckAndLoadBeforeQr:true,plateRechecksWithoutAnotherInference:true,manualEditsPreserved:true,historyDoesNotBlockCurrentAi:true,lateSessionResponseDiscarded:true,errors}));
 } finally {if(releaseTruck)releaseTruck();if(browser)await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
