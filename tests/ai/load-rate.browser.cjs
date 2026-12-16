// Production Dashboard; local-only fixtures exercise completion, strategy changes and stale responses.
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const runtime=process.env.CODEX_NODE_MODULES||path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||path.join(runtime,'playwright'));
const root=path.resolve(__dirname,'../..');
(async()=>{
 const {createServer}=await import(pathToFileURL(root+'/node_modules/vite/dist/node/index.js'));
 const vue=(await import(pathToFileURL(root+'/node_modules/@vitejs/plugin-vue/dist/index.mjs'))).default;
 const source=`import {createApp,h,ref,onMounted,nextTick} from 'vue';import {createPinia} from 'pinia';
 import {createRouter,createMemoryHistory} from 'vue-router';import Dashboard from '/src/views/Dashboard.vue';
 import {useAuthStore} from '/src/stores/useAuthStore';import {setInspectionSessionId} from '/src/services/inspectionSessionContext';
 const pinia=createPinia(),dashboard=ref();const app=createApp({setup(){onMounted(async()=>{await nextTick();window.state=dashboard.value.$.setupState;
 window.begin=id=>{window.state.doReset();setInspectionSessionId(id);window.state.intakeSession={sessionId:id,phase:'detecting',revision:1,booking:{},workflow:{},draft:{},lcdPhotos:[]}};
 window.finish=(url)=>{const s=window.state;s.xrayImageUrls={'200':url,'160':'',mosaic:''};s.intakeSession={...s.intakeSession,revision:s.intakeSession.revision+1,lcdPhotos:[{key:'transparent:1',url}]}};
 });return()=>h(Dashboard,{ref:dashboard})}});app.use(pinia);app.use(createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render:()=>null}}]}));
 useAuthStore().user={username:'load-fixture',realName:'本机测试',role:1};app.mount('#app');`;
 const server=await createServer({root,configFile:false,cacheDir:'node_modules/.vite-load-rate',resolve:{alias:{'@':root+'/src'}},
  define:{'import.meta.env.VITE_USE_MOCK':'"true"'},plugins:[vue(),{name:'load-fixture',resolveId(id){if(id==='/__load.ts')return id},
   load(id){if(id==='/__load.ts')return source},configureServer(s){s.middlewares.use((req,res,next)=>{if(req.url!=='/__load')return next();res.setHeader('Content-Type','text/html');res.end('<div id="app"></div><script type="module" src="/__load.ts"></script>')})}}],server:{host:'127.0.0.1',port:0}});
 let browser,hold=false,fail=false;const held=[],calls=[],errors=[],forbidden=[];
 try{
  await server.listen();browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));
  const png=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=100;c.height=30;return c.toDataURL().split(',')[1]}),'base64');
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());
   if(u.hostname!=='127.0.0.1'){forbidden.push(u.hostname);return route.abort()}
   if(u.pathname.startsWith('/fixture/'))return route.fulfill({contentType:'image/png',body:png});
   if(u.pathname.endsWith('/ai-load-rate')){
    const box=req.postData().includes('厢式货车'),call={box,session:req.headers()['x-inspection-session']};calls.push(call);
    if(hold)await new Promise(resolve=>held.push(resolve));
    return route.fulfill({status:fail?502:200,json:fail?{code:502,message:'fixture failure'}:{code:0,data:{load_rate_pct:box?80:20,scheme:box?'scheme1_box':'scheme2_other'}}}).catch(()=>{});
   }
   if(u.pathname.endsWith('/ai-truck-real'))return route.fulfill({status:502,json:{code:502,message:'recognition unavailable'}});
   if(/^\/api\/(booking|device\/.*control)/.test(u.pathname)){forbidden.push(u.pathname);return route.abort()}
   if(u.pathname.endsWith('/dict/container-types'))return route.fulfill({json:{code:0,data:[{type_code:'box',type_name:'厢式货车'},{type_code:'cold',type_name:'厢式冷藏车'},{type_code:'flat',type_name:'平板货车'},{type_code:'rail',type_name:'栏板货车'}]}});
   if(u.pathname.startsWith('/api/'))return route.fulfill({json:{code:0,data:[]}});
   if(u.pathname.startsWith('/mtx/'))return route.fulfill({status:503});return route.continue();
  });
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/__load');await page.waitForFunction(()=>window.begin);
  const settle=()=>page.waitForTimeout(180);
  const waitHeld=async()=>{const end=Date.now()+8000;while(!held.length){assert.ok(Date.now()<end,'load request was not held');await page.waitForTimeout(20)}};
  const release=()=>{while(held.length)held.shift()()};
  const type=async code=>{await page.evaluate(code=>window.state.form.containerType=code,code);await settle()};
  await page.evaluate(()=>window.begin('first'));
  for(let n=0;n<4;n++)await page.evaluate(n=>window.state.xrayImageUrls={'200':'/fixture/progressive-'+n+'.png','160':'',mosaic:''},n);
  await settle();assert.equal(calls.length,0);
  await page.evaluate(()=>window.finish('/fixture/complete.png'));
  await page.waitForFunction(()=>window.state.form.loadRate==='20');assert.equal(calls.length,1);assert.equal(calls[0].box,false);
  assert.equal(await page.evaluate(()=>window.state.form.containerType),'');
  for(const code of ['rail','flat',''])await type(code);assert.equal(calls.length,1);
  await type('box');await page.waitForFunction(()=>window.state.form.loadRate==='80');assert.equal(calls.length,2);
  await type('cold');assert.equal(calls.length,2);
  await type('flat');await page.waitForFunction(()=>window.state.form.loadRate==='20');assert.equal(calls.length,3);
  await type('box');await page.waitForFunction(()=>window.state.form.loadRate==='80');assert.equal(calls.length,4);
  hold=true;await type('flat');await waitHeld();hold=false;
  await type('box');await page.waitForFunction(()=>!window.state.aiLoadRateBusy&&window.state.form.loadRate==='80');release();await settle();
  assert.equal(calls.length,6);assert.equal(await page.evaluate(()=>window.state.aiContext.load.strategy),'scheme1_box');
  // Recognition failure cannot block the fallback computation.
  await page.evaluate(()=>{window.begin('failed-truck');window.finish('/fixture/no-truck.png');const s=window.state;s.bodyImageUrls={body:'/fixture/body.png',top:'',side:''};s.intakeSession={...s.intakeSession,lcdPhotos:[...s.intakeSession.lcdPhotos,{key:'body:1',url:s.bodyImageUrls.body}]}});
  await page.waitForFunction(()=>window.state.form.loadRate==='20'&&!!window.state.aiTruckRealError);
  // Explicit manual load-rate edits survive an in-flight calculation and later type switches.
  hold=true;await page.evaluate(()=>{window.begin('manual');window.finish('/fixture/manual.png')});await waitHeld();
  await page.evaluate(()=>window.state.form.loadRate='66');hold=false;release();await settle();const manualCount=calls.length;
  await type('box');assert.equal(calls.length,manualCount);assert.equal(await page.evaluate(()=>window.state.form.loadRate),'66');
  // A failed request exposes a retry action; ordinary strategy remains usable without a type.
  fail=true;await page.evaluate(()=>{window.begin('retry');window.finish('/fixture/retry.png')});
  await page.waitForFunction(()=>window.state.aiLoadRateError);fail=false;
  await page.evaluate(()=>window.state.scheduleAiLoadRate(true));await page.waitForFunction(()=>window.state.form.loadRate==='20');
  // Changing the image or the vehicle invalidates a previous request.
  hold=true;await page.evaluate(()=>{window.begin('old');window.finish('/fixture/old.png')});await waitHeld();
  hold=false;await page.evaluate(()=>window.finish('/fixture/new.png'));await page.waitForFunction(()=>window.state.aiContext.load?.source==='/fixture/new.png');
  release();await settle();assert.equal(await page.evaluate(()=>window.state.aiContext.load.source),'/fixture/new.png');
  hold=true;await type('box');await waitHeld();await page.evaluate(()=>window.begin('next'));hold=false;release();await settle();
  assert.equal(await page.evaluate(()=>window.state.form.loadRate),'');
  assert.deepEqual(errors,[]);assert.deepEqual(forbidden,[]);
  console.log('PASS: completed-image fallback, strategy transitions and dedup, late result rejection, manual protection, retry, failed recognition, reset');
 }finally{while(held.length)held.shift()();await browser?.close();await server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
