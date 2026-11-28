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
 let browser,releaseCrop,releaseOcr,releasePhotoSave;
 try{
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jOj0AAAAASUVORK5CYII=';
  const main='data:image/png;base64,'+png,hang=main+'#hang';
  const trailerPhoto=Buffer.concat([Buffer.from(png,'base64'),Buffer.from('trailer-original')]);
  let crops=0,ocrs=0,cropFail=true,hangOcrFail=false,holdCrop=false,holdOcr=false;
  let snapshot, uploadedPhoto, firstPhotoSave, cropUpload, ocrUpload;
  const sharedPhoto='/fixture/uploaded-shared.png';
  const calls=[];
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname!=='127.0.0.1')return route.abort();
   if(u.pathname.startsWith('/fixture/'))return route.fulfill({contentType:'image/png',body:u.pathname===sharedPhoto?uploadedPhoto:u.pathname.endsWith('hang.png')?trailerPhoto:Buffer.from(png,'base64')});
   if(!u.pathname.startsWith('/api/')&&!u.pathname.startsWith('/mtx/'))return route.continue();
   calls.push(u.pathname);
   if(u.pathname==='/api/inspection-session/current'&&snapshot){
    if(route.request().method()==='PATCH'){
     const {changes}=route.request().postDataJSON();
     if(!firstPhotoSave){
      firstPhotoSave=changes;
      await new Promise(resolve=>releasePhotoSave=resolve);
     }
     const context=changes.find(c=>c.path.join('.')==='aiContext.license')?.value;
     const current=snapshot.draft.licensePaths.license;
     for(const {path:[root,field],value,origin} of changes){
      if(origin==='ai'&&context&&current!==context.inputSource&&current!==context.source)continue;
      const saved=value==='data:image/png;base64,'+uploadedPhoto.toString('base64')?sharedPhoto:value;
      if(field)snapshot.draft[root]={...snapshot.draft[root],[field]:saved};
      else snapshot.draft[root]=saved;
     }
     snapshot.revision++;
    }
    return route.fulfill({json:{code:0,data:snapshot}});
   }
   if(u.pathname.endsWith('/license/ai-crop')){
    crops++;
    cropUpload=route.request().postDataBuffer();
    if(holdCrop)await new Promise(resolve=>releaseCrop=resolve);
    if(cropFail)return route.fulfill({status:502,json:{code:502,message:'fixture crop unavailable'}});
    const hasHang=cropUpload.includes(Buffer.from('crop_image2'));
    return route.fulfill({json:{code:0,data:{mainDataUrl:main,hangDataUrl:hasHang?hang:'',imageDataUrl:hasHang?main+'#stitched':main,mode:hasHang?'stitch':'single'}}});
   }
   if(u.pathname.endsWith('/ocr/driving-license')){
    ocrs++;
    ocrUpload=route.request().postDataBuffer();
    if(holdOcr)await new Promise(resolve=>releaseOcr=resolve);
    const hasHang=ocrUpload.includes(Buffer.from('name="hang_image"'));
    const range=hasHang
     ? {weight_range_scope:'combination',...(hangOcrFail?{weight_range_error:'挂车行驶证OCR未成功，请重试'}:{weight_min:39000.02,weight_max:46850.05})}
     : {weight_min:13000,weight_max:16800};
    return route.fulfill({json:{code:0,data:{plate_number:'鄂A12345',...range}}});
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
  assert.match(await page.locator('.license-ai-message').textContent(),/重试时同时裁剪和识别原图/);
  cropFail=false;holdCrop=true;
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await page.waitForFunction(()=>window.aiTest.licenseAiStatus==='正在裁剪和识别行驶证…');
  await page.waitForFunction(()=>window.aiTest.weightRangeHint==='(39000.02-46850.05)');
  assert(ocrUpload.includes(trailerPhoto),'挂车 OCR 必须发送挂车原图');
  assert.equal(await page.getByRole('button',{name:'处理中…',exact:true}).isDisabled(),true);
  assert.equal(ocrs,2,'裁剪响应挂起时 OCR 已经完成');
  assert.equal(await run(()=>window.aiTest.licensePaths.license),'/fixture/main.png');
  releaseCrop();holdCrop=false;await done();
  assert.equal(crops,2);assert.equal(ocrs,2);
  assert.equal(await page.locator('.group-title .ai-mark').count(),2);
  assert.equal(await page.locator('.license-view img').first().getAttribute('src'),main);
  assert.equal(await run(()=>window.aiTest.aiContext.license.plateSource),main);
  assert.equal(await run(()=>window.aiTest.aiContext.license.ocrDone),true);
  assert.match(await page.locator('.license-ai-message').textContent(),/已裁剪，重试将重新识别文字/);
  assert.equal(await page.locator('.weight-hint .ai-mark').innerText(),'AI参考');
  assert.match(await page.locator('.weight-hint').textContent(),/39000\.0-46850\.1/);
  const weight=page.getByPlaceholder('出口称重（kg）');
  for(const [value, color] of [['39000','rgb(220, 38, 38)'],['39001','rgb(21, 128, 61)'],['46850','rgb(21, 128, 61)'],['46851','rgb(220, 38, 38)']]){
   await page.evaluate(value=>{window.aiTest.form.weight=value},value);
   assert.equal(await weight.evaluate(el=>getComputedStyle(el).color),color);
  }
  // Already-cropped images retry OCR only; preserve manually confirmed fields.
  await run(()=>{const v=window.aiTest;v.onPlateConfirm('鄂B88888',v.form.plateColor);v.form.phone='13800000000';v.form.weight='15500'});
  await page.getByRole('button',{name:'重试',exact:true}).click();await done();
  assert.equal(crops,2);assert.equal(ocrs,3);
  assert.equal(await run(()=>window.aiTest.form.plate),'鄂B88888');
  assert.equal(await run(()=>window.aiTest.form.phone),'13800000000');
  assert.equal(await run(()=>window.aiTest.form.weight),'15500');
  assert.equal(await page.locator('.group-title .ai-mark').count(),2);
  hangOcrFail=true;
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await page.waitForFunction(()=>window.aiTest.licenseAiStatus.startsWith('挂车行驶证OCR未成功')&&!window.aiTest.aiLicenseCropBusy);
  assert.equal(crops,2);assert.equal(ocrs,4);
  assert.equal(await page.locator('.weight-hint').count(),0);
  assert(!/weight-out-of-range|weight-in-range/.test(await weight.getAttribute('class')));
  hangOcrFail=false;
  await page.getByRole('button',{name:'重试',exact:true}).click();await done();
  assert(ocrUpload.includes(trailerPhoto),'已裁剪后的 OCR 重试仍用挂车原图');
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
  // Select a file through the real upload control while the server still has the old photo.
  const oldPhoto='/fixture/old-shared.png';
  snapshot={sessionId:'license-upload-retry',revision:40,phase:'detecting',booking:{},workflow:{},draft:{
   licensePaths:{license:oldPhoto,licenseGc:'',licenseStitched:oldPhoto},captureThumbs:{license:oldPhoto},
   aiMarks:{license:oldPhoto},aiContext:{license:{source:oldPhoto,inputSource:oldPhoto,ocrDone:true}},
  }};
  await page.evaluate(initial=>window.aiTest.sharedSession.receive(initial),snapshot);
  await run(()=>window.aiTest.showLicenseDialog=true);
  const uploadData=await run(()=>{
   const canvas=document.createElement('canvas');canvas.width=8;canvas.height=8;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#ac3344';ctx.fillRect(0,0,8,8);
   return canvas.toDataURL('image/png');
  });
  uploadedPhoto=Buffer.from(uploadData.split(',')[1],'base64');
  await page.getByRole('button',{name:'主行驶证删除',exact:true}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'是(Yes)',exact:true}).click();
  await page.getByText('点击拍摄主行驶证',{exact:true}).click();
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'选择照片'}).click()]);
  await chooser.setFiles({name:'new-license.png',mimeType:'image/png',buffer:uploadedPhoto});
  await page.waitForFunction(data=>document.querySelector('.license-view img')?.getAttribute('src')===data,uploadData);
  const cropsBeforeUploadRetry=crops;
  await Promise.all([
   page.waitForRequest(req=>req.method()==='PATCH'&&new URL(req.url()).pathname==='/api/inspection-session/current'),
   page.getByRole('button',{name:'重试',exact:true}).click(),
  ]);
  await page.waitForTimeout(950); // 跨过 800ms 自动裁剪定时器，确认同步期间不会另起裁剪。
  assert.equal(crops,cropsBeforeUploadRetry,'裁剪不能抢在新原图同步之前');
  assert(firstPhotoSave.some(c=>c.path.join('.')==='licensePaths.license'&&c.value===uploadData&&!c.origin));
  assert.equal(await page.locator('.license-view img').first().getAttribute('src'),uploadData);
  holdOcr=true;releaseOcr=undefined;
  releasePhotoSave();
  await page.waitForFunction(()=>window.aiTest.licensePaths.license.startsWith('data:')&&window.aiTest.aiContext.license?.ocrDone===false);
  const ocrDeadline=Date.now()+5000;
  while(!releaseOcr && Date.now()<ocrDeadline)await new Promise(r=>setTimeout(r,20));
  assert(releaseOcr,'OCR 请求未发出');
  assert(ocrUpload.includes(uploadedPhoto),'OCR 必须收到裁剪前原图的字节');
  assert.equal(await run(()=>window.aiTest.aiLicenseCropBusy),true,'OCR 挂起时裁剪结果已可显示');
  holdOcr=false;releaseOcr();await done();
  assert.equal(crops,cropsBeforeUploadRetry+1);
  assert(cropUpload.includes(uploadedPhoto),'裁剪请求必须包含新上传照片的内容');
  assert.equal(await run(()=>window.aiTest.aiContext.license.inputSource),sharedPhoto);
  await page.waitForFunction(()=>document.querySelector('.session-sync-status')?.textContent==='已同步'||window.aiTest.syncMessage==='已同步');
  assert.equal(snapshot.draft.licensePaths.license,main);
  assert.equal(await page.locator('.license-view img').first().getAttribute('src'),main);
  await page.getByRole('button',{name:'重试',exact:true}).click();await done();
  assert(ocrUpload.includes(uploadedPhoto),'已裁剪后的 OCR 重试仍用主证原图');
  assert.equal(crops,cropsBeforeUploadRetry+1,'OCR 重试无需再次裁剪');
  // A later trailer photo can trigger another crop, while OCR still uses the first main image.
  await page.locator('.drv-dialog').evaluate(el=>{
   const dialog=el.__vueParentComponent.setupState;
   dialog.pickTarget='gc';
   dialog.onCameraCapture('/fixture/new-hang.png');
  });
  await page.getByRole('button',{name:'重试',exact:true}).click();await done();
  assert(cropUpload.includes(Buffer.from('crop_image2')));
  assert(ocrUpload.includes(uploadedPhoto),'补传挂车证后 OCR 仍用主证原图');
  assert.equal(await run(()=>window.aiTest.aiContext.license.ocrSource),sharedPhoto);
  assert.equal(await run(()=>window.aiTest.aiContext.license.hangOcrSource),'/fixture/new-hang.png');
  assert(ocrUpload.includes(trailerPhoto),'补传挂车证后 OCR 使用新挂车原图');
  // 旧版本的草稿可能已有主车范围和双证裁剪结果。恢复后应补做双证 OCR。
  const croppedTrailer='/fixture/cropped-hang.png';
  snapshot={sessionId:'legacy-trailer',revision:70,phase:'detecting',booking:{},workflow:{},draft:{
   form:{weight:'40000'},licensePaths:{license:sharedPhoto,licenseGc:croppedTrailer,licenseStitched:sharedPhoto},
   aiMarks:{license:sharedPhoto,licenseGc:croppedTrailer,weightRange:'(13000-16800)'},
   aiContext:{license:{source:sharedPhoto,hangSource:croppedTrailer,inputHangSource:'/fixture/new-hang.png',ocrDone:true}},
  }};
  holdOcr=true;releaseOcr=undefined;
  const cropsBeforeRestore=crops;
  const ocrsBeforeRestore=ocrs;
  await page.evaluate(initial=>window.aiTest.sharedSession.receive(initial),snapshot);
  await page.waitForFunction(()=>window.aiTest.licenseAiStatus==='正在OCR识别…');
  assert.equal(await page.locator('.weight-hint').count(),0,'恢复旧草稿时隐藏主车区间');
  const restoreDeadline=Date.now()+5000;
  while(!releaseOcr && Date.now()<restoreDeadline)await new Promise(r=>setTimeout(r,20));
  assert(releaseOcr,'旧草稿未发起 OCR');
  holdOcr=false;releaseOcr();await done();
  assert.equal(crops,cropsBeforeRestore,'旧草稿只补识别，不重新裁剪');
  assert.equal(ocrs,ocrsBeforeRestore+1);
  assert.equal(await run(()=>window.aiTest.weightRangeHint),'(39000.02-46850.05)');
  assert.equal(await weight.evaluate(el=>getComputedStyle(el).color),'rgb(21, 128, 61)');
  assert.deepEqual(errors,[]);
  assert(!calls.some(p=>/\/booking\/(accept|open|stop|reset)|\/device\/control/.test(p)));
  console.log(JSON.stringify({result:'PASS',cases:['crop failure keeps originals and OCR result','OCR completes while crop is pending','busy retry disabled','cropped retry runs OCR on both originals','rounded display and unrounded red/green comparison','trailer OCR failure clears range and retries without recropping','manual plate/phone/weight preserved','dialog photo replacement retries latest image','late OCR discarded after clearing','file selection persists before parallel crop and OCR','crop completes while original-image OCR is pending','adding a trailer keeps original main OCR input','legacy trailer draft recomputes the range'],crops,ocrs,errors,deviceActions:0},null,2));
 }finally{releaseCrop?.();releaseOcr?.();releasePhotoSave?.();if(browser)await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
