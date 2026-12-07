// Real Vue component + actual backend + actual receiver. All business data is
// temporary SQLite; only loopback servers are reachable from the browser.
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const runtime=process.env.CODEX_NODE_MODULES||'/Users/lcz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||path.join(runtime,'playwright'));
const root=path.resolve(__dirname,'../..'),workspace=path.dirname(root);
async function intakeStatus(page, expected) {
 const opened = await page.getByRole('dialog').count() === 0;
 if (opened) await page.getByRole('button',{name:/司机上传资料/}).click();
 if (expected) await page.waitForFunction(value=>document.querySelector('.intake-status')?.textContent.includes(value),expected);
 const text = await page.locator('.intake-status').textContent();
 if (opened) await page.getByRole('button',{name:'关闭',exact:true}).click();
 return text;
}

(async()=>{
 const python=process.env.INTAKE_TEST_PYTHON||path.join(workspace,'flask_backend/.venv/bin/python');
 const child=spawn(python,[path.join(__dirname,'fixture_server.py')],{cwd:workspace,stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',b=>{stderr+=b});
 let server,browser;
 try{
  const port=await new Promise((resolve,reject)=>{
   let out=''; const timeout=setTimeout(()=>reject(Error('Fixture start timeout '+stderr)),15000);
   child.once('exit',code=>{clearTimeout(timeout);reject(Error('Fixture exited '+code+' '+stderr))});
   child.stdout.on('data',b=>{out+=b;try{const data=JSON.parse(out.split('\n').find(x=>x.startsWith('{')));clearTimeout(timeout);resolve(data.port)}catch{}});
  });
  const target='http://127.0.0.1:'+port;
  const {createServer}=await import(pathToFileURL(root+'/node_modules/vite/dist/node/index.js'));
  const vue=(await import(pathToFileURL(root+'/node_modules/@vitejs/plugin-vue/dist/index.mjs'))).default;
  const fixture=`import {createApp,h,ref,onMounted,onUnmounted} from 'vue';
import Panel from '/src/components/DriverIntakePanel.vue';
const boot=await(await fetch('/__test__/bootstrap')).json();
localStorage.setItem('lvtong_token',boot.token);
createApp({setup(){
 const session=ref(boot.session); let timer;
 onMounted(()=>{timer=setInterval(async()=>{
  const response=await fetch('/api/inspection-session/current',{headers:{Authorization:'Bearer '+boot.token}});
  session.value=(await response.json()).data;
 },300)});
 onUnmounted(()=>clearInterval(timer));
 return ()=>h(Panel,{session:session.value,beforeChange:async()=>{},onChanged:s=>{session.value=s}});
}}).mount('#app');`;
  server=await createServer({configFile:false,root,plugins:[vue(),{name:'intake-fixture',configureServer(s){s.middlewares.use((req,res,next)=>{if(req.url==='/tests/intake/'){res.setHeader('Content-Type','text/html');res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="background:#0b1523"><div id="app"></div><script type="module" src="/intake-fixture.js"></script></body></html>');return}next()})},resolveId(id){if(id==='/intake-fixture.js')return '\0intake-fixture'},load(id){if(id==='\0intake-fixture')return fixture}}],resolve:{alias:{'@':root+'/src'}},define:{'import.meta.env.VITE_USE_MOCK':'"false"','__VUE_OPTIONS_API__':'true','__VUE_PROD_DEVTOOLS__':'false'},server:{host:'127.0.0.1',port:0,proxy:{'/api':{target},'/__test__':{target}}}});
  await server.listen();const address=server.httpServer.address();const base='http://127.0.0.1:'+address.port;
  browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const errors=[];
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await context.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  const page=await context.newPage(),pad=await context.newPage();
  await page.goto(base+'/tests/intake/'); await pad.goto(base+'/tests/intake/');
  await page.getByRole('button',{name:/司机上传资料/}).click();
  await pad.getByRole('button',{name:/司机上传资料/}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.intake-row').length===3);
  assert.equal(await page.getByRole('dialog',{name:'选择司机上传资料'}).count(),1);
  assert.equal(await page.getByLabel('查询司机资料').evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(await page.getByRole('button',{name:/司机上传资料/}).evaluate(el=>el===document.activeElement),true);
  await page.getByRole('button',{name:/司机上传资料/}).click();
  await page.getByRole('button',{name:'关闭',exact:true}).focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.getByRole('button',{name:'关闭司机资料',exact:true}).evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.getByRole('button',{name:'关闭',exact:true}).evaluate(el=>el===document.activeElement),true);
  await page.getByLabel('查询司机资料').fill('不存在的车牌');
  await page.getByLabel('查询司机资料').press('Enter');
  await page.waitForFunction(()=>document.querySelector('.intake-empty')?.textContent.includes('暂无符合条件的资料'));
  await page.getByRole('button',{name:'清空',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.intake-row').length===3);
  const action=async body=>{
   const response=await fetch(target+'/__test__/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   assert.equal(response.status,200); return response.json();
  };
  const bootstrap=await (await fetch(target+'/__test__/bootstrap')).json();
  const session=async()=>{
   const response=await fetch(target+'/api/inspection-session/current',{headers:{Authorization:'Bearer '+bootstrap.token}});
   return (await response.json()).data;
  };
  const inspect=async(p,plate)=>{
   await p.locator('.intake-row').filter({hasText:plate}).click();
   await p.waitForFunction(()=>document.querySelectorAll('.intake-thumbnails img').length===4 && document.querySelector('.intake-preview')?.getAttribute('aria-busy')==='false');
   await p.waitForFunction(()=>[...document.querySelectorAll('.intake-preview img')].every(img=>img.complete&&img.naturalWidth>0));
  };
  const adoption=async(p,expected)=>{
   await p.waitForFunction(value=>document.querySelector('.intake-adopt')?.getAttribute('aria-pressed')===String(value),expected);
   await p.waitForFunction(()=>!document.querySelector('.intake-adopt')?.disabled);
  };
  const toggle=async(p,expected)=>{await p.locator('.intake-adopt').click();await adoption(p,expected)};
  const selectedIndex=p=>p.locator('.intake-thumbnails button[aria-pressed=true]').evaluate(el=>[...el.parentElement.children].indexOf(el));
  await action({kind:'scan',plate:'鄂A12345'});
  await page.waitForFunction(()=>document.querySelector('.intake-row')?.textContent.includes('车牌一致'));
  await inspect(page,'鄂A12345');
  const beforeRetake=await session();
  const retakeMessages=['行驶证不清晰，请重新拍照','挂车证不清晰，请重新拍照','货物照不清晰，请重新拍照'];
  for(const [index,message] of retakeMessages.entries()){
   await page.locator('.intake-thumbnails button').nth(index).click();
   await page.getByRole('button',{name:'重拍',exact:true}).click();
   await page.waitForFunction(text=>document.querySelector('.intake-retake-notice')?.textContent.includes(text),message);
  }
  const commands=await (await fetch(target+'/__test__/display')).json();
  assert.equal(commands.length,6);
  for(const [index,message] of retakeMessages.entries()){
   assert.equal(commands[index*2].body.info.line1,message);
   assert.equal(commands[index*2].body.info.qrcode,'test-qr');
   assert.ok(commands[index*2+1].url.endsWith('/playText'));
   assert.deepEqual(commands[index*2+1].body,{soundText:message});
  }
  assert.deepEqual(await session(),beforeRetake,'重拍提示不能改变已采用照片或检测数据');
  await page.locator('.intake-thumbnails button').nth(0).click();
  assert.equal(await selectedIndex(page),0);
  await page.getByRole('button',{name:'行驶证',exact:true}).click();assert.equal(await selectedIndex(page),1);
  await page.getByRole('button',{name:'行驶证',exact:true}).click();assert.equal(await selectedIndex(page),0);
  await page.getByRole('button',{name:'货物照',exact:true}).click();assert.equal(await selectedIndex(page),2);
  await page.getByRole('button',{name:'货物照',exact:true}).click();assert.equal(await selectedIndex(page),3);
  await page.getByRole('button',{name:'货物照',exact:true}).click();assert.equal(await selectedIndex(page),2);
  await toggle(page,true);
  let saved=await session();
  assert.equal(saved.draft.captureLists.goods.length,1);
  assert.equal(saved.draft.form.phone,'13800000000');
  assert.equal(saved.draft.licensePaths,undefined);
  await inspect(pad,'鄂A12345');
  await pad.getByRole('button',{name:'货物照',exact:true}).click();await adoption(pad,true);
  await toggle(page,false);await adoption(pad,false);
  saved=await session();
  assert.deepEqual(saved.draft.captureLists.goods,[]);
  assert.equal(saved.draft.form.phone,'13800000000','取消照片应保留最后采用的手机号');
  for(const index of [0,1,2,3]){
   await page.locator('.intake-thumbnails button').nth(index).click();await toggle(page,true);
  }
  saved=await session();
  assert.equal(saved.intakeSelection.photos.length,4);
  assert.equal(saved.draft.captureLists.goods.length,2);
  const originalMain=saved.draft.licensePaths.license;
  await inspect(page,'鄂B67890');
  await page.getByRole('button',{name:'货物照',exact:true}).click();
  await page.locator('.intake-adopt').click();
  await page.waitForFunction(()=>document.querySelector('[role=alert]')?.textContent.includes('车牌'));
  assert.equal((await session()).draft.form.phone,'13800000000');
  await page.getByLabel('已核对照片，确认采用车牌不一致的资料').check();
  await toggle(page,true);
  saved=await session();
  assert.equal(saved.draft.captureLists.goods.length,3);
  assert.equal(saved.draft.form.phone,'13800000001');
  assert.equal(saved.draft.licensePaths.license,originalMain);
  await toggle(page,false);
  saved=await session();
  assert.equal(saved.draft.captureLists.goods.length,2);
  assert.equal(saved.draft.form.phone,'13800000001');
  await page.getByRole('button',{name:'一键采用',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.intake-adopted-badge').length===4);
  assert.equal(await page.getByRole('dialog').count(),1,'采用后保留弹窗供继续核对');
  saved=await session();
  assert.equal(saved.draft.captureLists.goods.length,2);
  assert.notEqual(saved.draft.licensePaths.license,originalMain);
  assert.equal(saved.draft.form.phone,'13800000001');
  assert.equal(new Set(saved.intakeSelection.photos.map(p=>p.uuid)).size,1);
  await intakeStatus(pad,'已采用 4 张照片');
  await inspect(pad,'鄂B67890');
  await pad.getByRole('button',{name:'货物照',exact:true}).click();await adoption(pad,true);
  const adoptedUrl=saved.draft.captureLists.goods[0];
  assert.match(adoptedUrl,/^\/api\/images\/driver-intake\/npu\/adopted\//);
  const readAdopted=async()=>Buffer.from(await (await fetch(target+adoptedUrl,{headers:{Authorization:'Bearer '+bootstrap.token}})).arrayBuffer());
  const originalBytes=await readAdopted();
  const replacement=await action({kind:'seed',phone:'13800000001',plate:'鄂B22222'});
  await page.waitForFunction(()=>document.querySelector('.intake-list')?.textContent.includes('鄂B22222'));
  assert.equal(await page.locator('.intake-row').count(),3,'同手机号多次上传只保留最新记录');
  assert.equal(await page.locator('.intake-row').filter({hasText:'鄂B67890'}).count(),0);
  assert.equal(await page.locator('.intake-preview').count(),0,'旧记录更新后应重新选择预览');
  assert.deepEqual((await session()).draft,saved.draft,'更新上传记录不能修改检测中已采用的图片');
  assert.deepEqual(await readAdopted(),originalBytes);
  await inspect(page,'鄂B22222');
  assert.equal(await page.locator('.intake-adopted-badge').count(),0);
  const broken='**/records/'+replacement.item.uuid+'/photos/'+replacement.item.photos[0].id;
  await page.route(broken,r=>r.fulfill({status:503,body:'unavailable'}));
  await page.locator('.intake-row').filter({hasText:'鄂B22222'}).click();
  await page.waitForFunction(()=>document.querySelector('.intake-preview')?.getAttribute('aria-busy')==='false' && document.querySelectorAll('.intake-thumbnails img').length===3);
  assert.equal(await page.getByRole('button',{name:'一键采用',exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:'货物照',exact:true}).click();
  await page.getByLabel('已核对照片，确认采用车牌不一致的资料').check();
  await toggle(page,true);
  assert.equal((await session()).draft.captureLists.goods.length,3,'其他照片读取失败时仍可逐张采用可用图片');
  await page.unroute(broken);
  await inspect(page,'鄂B22222');
  await page.getByRole('button',{name:'货物照',exact:true}).click();
  await adoption(page,true);
  await action({kind:'ocr',plate:'鄂A12345'});
  await action({kind:'seed',plate:'鄂D66666'});
  await page.waitForFunction(()=>document.querySelectorAll('.intake-row').length===4);
  await page.getByLabel('查找更早资料').check();
  await page.waitForFunction(()=>document.querySelectorAll('.intake-row').length===5);
  const out=path.join(__dirname,'artifacts');fs.mkdirSync(out,{recursive:true});
  for(const viewport of [{width:1920,height:1080},{width:1440,height:1000},{width:1280,height:720},{width:1180,height:820},{width:820,height:1180},{width:390,height:844}]){
   await page.setViewportSize(viewport);
   await page.screenshot({path:path.join(out,'modal-'+viewport.width+'.png'),fullPage:true});
   const bounds=await page.getByRole('dialog').boundingBox();
   assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=viewport.width+1&&bounds.y+bounds.height<=viewport.height+1,'弹窗应完整位于屏幕内');
   assert.equal(await page.getByRole('dialog').evaluate(el=>el.scrollWidth>el.clientWidth+1),false,'弹窗不应横向溢出');
   const image=await page.locator('.intake-current-image img').boundingBox();
   assert.ok(image.width>80&&image.height>60,'当前图片应有可用的预览尺寸 '+JSON.stringify({viewport,image}));
   const button=await page.locator('.intake-adopt').boundingBox();
   const retake=await page.locator('.intake-retake').boundingBox();
   assert.equal(retake.x,button.x,'重拍和采用应上下对齐');
   assert.equal(retake.width,button.width,'重拍和采用应等宽');
   assert.equal(retake.height,button.height,'重拍和采用应等高');
   assert.ok(retake.y+retake.height<button.y,'重拍应在采用上方');
   assert.ok(button.x>=image.x+image.width,'采用按钮应在当前图片右侧');
  }
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('.intake-workspace').evaluate(el=>el.scrollTop=0);
  await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
  await pad.setViewportSize({width:820,height:1180});
  await pad.screenshot({path:path.join(out,'pad.png'),fullPage:true});
  await action({kind:'reset'});
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await intakeStatus(page,'尚未采用照片');
  assert.equal(await page.locator('.intake-preview').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: photo-type retake display and voice; vertically stacked equal-sized buttons; category cycling and thumbnails; single adopt/cancel; last adopted phone; independent license slots and goods; PC/Pad synchronization; mismatch confirmation; one-click adoption; phone deduplication; immutable adopted files; partial photo failure; six responsive viewports; focus trap; search; OCR; reset isolation.');
 }finally{if(browser)await browser.close();if(server)await server.close();child.kill('SIGTERM')}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
