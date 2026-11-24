// Exercise the real Dashboard/dialog with all AI, business and device calls isolated.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const runtime=process.env.CODEX_NODE_MODULES||'/Users/lcz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||path.join(runtime,'playwright'));
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'artifacts');
(async()=>{
 const {createServer}=await import(pathToFileURL(root+'/node_modules/vite/dist/node/index.js'));
 const vue=(await import(pathToFileURL(root+'/node_modules/@vitejs/plugin-vue/dist/index.mjs'))).default;
 const source=`import {createApp,h,ref,onMounted,nextTick} from 'vue';
import {createPinia} from 'pinia';import {createRouter,createMemoryHistory} from 'vue-router';
import Dashboard from '/src/views/Dashboard.vue';import ScreenScaler from '/src/layout/ScreenScaler.vue';
import {useAuthStore} from '/src/stores/useAuthStore';
import '/src/styles/global.scss';import '/src/styles/fitted-screen.scss';
const pinia=createPinia(),dashboard=ref();
const app=createApp({setup(){onMounted(async()=>{await nextTick();window.aiTest=dashboard.value.$.setupState});return()=>h(ScreenScaler,{},()=>h(Dashboard,{ref:dashboard}))}});
app.use(pinia);app.use(createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]}));
useAuthStore().user={username:'license-fixture',realName:'本地测试',role:1};app.mount('#app');`;
 const server=await createServer({configFile:false,root,plugins:[vue(),{name:'license-fixture',configureServer(s){s.middlewares.use((req,res,next)=>{
  if(req.url==='/tests/license-retry/'){res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div><script type="module" src="/license-fixture.js"></script></body></html>');return}next();
 })},resolveId(id){if(id==='/license-fixture.js')return '\0license-fixture'},load(id){if(id==='\0license-fixture')return source}}],resolve:{alias:{'@':root+'/src'}},define:{'import.meta.env.VITE_USE_MOCK':'"true"'},server:{host:'127.0.0.1',port:0}});
 let browser,releaseCrop,releaseOcr;
 try{
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jOj0AAAAASUVORK5CYII=';
  const main='data:image/png;base64,'+png,hang=main+'#hang';
  let crops=0,ocrs=0,cropFail=true,ocrFail=false,holdCrop=false,holdOcr=false;
  const calls=[];
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname!=='127.0.0.1')return route.abort();
   if(u.pathname.startsWith('/fixture/'))return route.fulfill({contentType:'image/png',body:Buffer.from(png,'base64')});
   if(!u.pathname.startsWith('/api/')&&!u.pathname.startsWith('/mtx/'))return route.continue();
   calls.push(u.pathname);
   if(u.pathname.endsWith('/license/ai-crop')){
    crops++;
    if(holdCrop)await new Promise(resolve=>releaseCrop=resolve);
    if(cropFail)return route.fulfill({status:502,json:{code:502,message:'fixture crop unavailable'}});
    const hasHang=route.request().postDataBuffer().includes(Buffer.from('crop_image2'));
    return route.fulfill({json:{code:0,data:{mainDataUrl:main,hangDataUrl:hasHang?hang:'',imageDataUrl:hasHang?main+'#stitched':main,mode:hasHang?'stitch':'single'}}});
   }
   if(u.pathname.endsWith('/ocr/driving-license')){
    ocrs++;
    if(holdOcr)await new Promise(resolve=>releaseOcr=resolve);
    if(ocrFail)return route.fulfill({status:502,json:{code:502,message:'fixture OCR unavailable'}});
    return route.fulfill({json:{code:0,data:{plate_number:'鄂A12345',weight_min:13000,weight_max:16800}}});
   }
   if(u.pathname==='/api/dict/products')return route.fulfill({json:{code:0,data:{items:[],total:0}}});
   if(u.pathname.endsWith('/ai-status'))return route.fulfill({json:{code:0,data:{status:'ready'}}});
   return route.fulfill({json:{code:0,data:[]}});
  });
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/tests/license-retry/');
  await page.waitForFunction(()=>!!window.aiTest);
  const run=fn=>page.evaluate(fn);
  const done=()=>page.waitForFunction(()=>window.aiTest.licenseAiStatus==='裁剪、OCR已完成'&&!window.aiTest.aiLicenseCropBusy);
  await run(()=>{const v=window.aiTest;v.licensePaths={license:'/fixture/main.png',licenseGc:'/fixture/hang.png',licenseStitched:''}});
  await page.waitForFunction(()=>window.aiTest.licenseAiStatus.includes('裁剪未成功，OCR已完成')&&!window.aiTest.aiLicenseCropBusy);
  assert.equal(crops,1);assert.equal(ocrs,1);
  assert.equal(await run(()=>window.aiTest.licensePaths.license),'/fixture/main.png');
  await run(()=>window.aiTest.showLicenseDialog=true);
  assert.match(await page.locator('.license-ai-message').textContent(),/重试时先自动裁剪/);
  cropFail=false;holdCrop=true;
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await page.waitForFunction(()=>window.aiTest.licenseAiStatus==='正在裁剪行驶证…');
  while(!releaseCrop)await new Promise(r=>setTimeout(r,20));
  assert.equal(await page.getByRole('button',{name:'处理中…',exact:true}).isDisabled(),true);
  assert.equal(await run(()=>window.aiTest.weightRangeHint),'','重试期间不能沿用旧称重参考');
  assert.equal(await run(()=>window.aiTest.aiMarks.weightRange),'');
  releaseCrop();holdCrop=false;await done();
  assert.equal(crops,2);assert.equal(ocrs,2);
  assert.equal(await page.locator('.group-title .ai-mark').count(),2);
  assert.equal(await page.locator('.license-view img').first().getAttribute('src'),main);
  assert.match(await page.locator('.license-ai-message').textContent(),/已裁剪，重试将重新识别文字/);
  // Already-cropped images retry OCR only; preserve manually confirmed fields.
  await run(()=>{const v=window.aiTest;v.onPlateConfirm('鄂B88888',v.form.plateColor);v.form.phone='13800000000';v.form.weight='15500'});
  await page.getByRole('button',{name:'重试',exact:true}).click();await done();
  assert.equal(crops,2);assert.equal(ocrs,3);
  assert.equal(await run(()=>window.aiTest.form.plate),'鄂B88888');
  assert.equal(await run(()=>window.aiTest.form.phone),'13800000000');
  assert.equal(await run(()=>window.aiTest.form.weight),'15500');
  assert.equal(await page.locator('.group-title .ai-mark').count(),2);
  ocrFail=true;
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await page.waitForFunction(()=>window.aiTest.licenseAiStatus.startsWith('OCR未成功')&&!window.aiTest.aiLicenseCropBusy);
  assert.equal(crops,2);assert.equal(ocrs,4);
  ocrFail=false;
  await page.getByRole('button',{name:'重试',exact:true}).click();await done();
  assert.equal(crops,2);assert.equal(ocrs,5);
  // A newly captured image inside the still-open dialog must be used immediately.
  await page.locator('.drv-dialog').evaluate(el=>{const dialog=el.__vueParentComponent.setupState;dialog.pickTarget='main';dialog.onCameraCapture('/fixture/dialog-new.png')});
  assert.notEqual(await run(()=>window.aiTest.licensePaths.license),'/fixture/dialog-new.png');
  await page.getByRole('button',{name:'重试',exact:true}).click();await done();
  assert.equal(crops,3);assert.equal(ocrs,6);
  assert.equal(await run(()=>window.aiTest.aiContext.license.inputSource),'/fixture/dialog-new.png');
  assert.equal(await page.locator('.license-view img').first().getAttribute('src'),main);
  fs.mkdirSync(out,{recursive:true});await page.screenshot({path:path.join(out,'license-retry.png')});
  // Clearing a record during a delayed retry cannot resurrect old photos or OCR.
  holdOcr=true;
  await page.getByRole('button',{name:'重试',exact:true}).click();
  while(!releaseOcr)await new Promise(r=>setTimeout(r,20));
  await run(()=>{window.aiTest.licensePaths={license:'',licenseGc:'',licenseStitched:''};window.aiTest.form.plate='新车牌'});
  releaseOcr();holdOcr=false;await page.waitForTimeout(150);
  assert.equal(await run(()=>window.aiTest.licensePaths.license),'');
  assert.equal(await run(()=>window.aiTest.form.plate),'新车牌');
  assert.deepEqual(errors,[]);
  assert(!calls.some(p=>/\/booking\/(accept|open|stop|reset)|\/device\/control/.test(p)));
  console.log(JSON.stringify({result:'PASS',cases:['crop failure keeps originals and OCR fallback','uncropped retry crops then OCR','busy retry disabled','cropped retry runs only OCR','OCR failure retries without recropping','manual plate/phone/weight preserved','dialog photo replacement retries latest image','late OCR discarded after clearing'],crops,ocrs,errors,deviceActions:0},null,2));
 }finally{releaseCrop?.();releaseOcr?.();if(browser)await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
