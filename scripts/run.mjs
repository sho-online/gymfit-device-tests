import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CDP } from './cdp.mjs';

const args = {};
for (const a of process.argv.slice(2)) {
  const m = a.replace(/^--/, '');
  const i = m.indexOf('=');
  if (i < 0) args[m] = true; else args[m.slice(0, i)] = m.slice(i + 1);
}
const BASE = args.url || 'https://gym-fit.nada3tia-1100.workers.dev/';
const OUT = args.out || 'out';
const LABEL = args.label || 'unknown';
const USE_ADB = !!args.adb;
const PIN = process.env.GYM_PIN || '1234';
const ENDPOINT = args.endpoint || 'http://127.0.0.1:9222';
const VIEWPORT = args.viewport || '';
const NO_POPUP = !!args['no-popup'];   // "1440x900" -> emulation override (desktop only)
fs.mkdirSync(OUT, { recursive: true });

const R = { label: LABEL, base: BASE, startedAt: new Date().toISOString(), steps: [], consoleErrors: [], exceptions: [], logEntries: [], shots: [], measures: {}, meta: {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const save = () => fs.writeFileSync(path.join(OUT, 'results-' + LABEL + '.json'), JSON.stringify(R, null, 2));

const MEASURE = `
  const de=document.documentElement, vw=innerWidth, vh=innerHeight;
  const vis = el => { const s=getComputedStyle(el); const r=el.getBoundingClientRect(); return s.display!=='none' && s.visibility!=='hidden' && r.width>0 && r.height>0; };
  const over=[], small=[], clipped=[];
  document.querySelectorAll('body *').forEach(el=>{
    if(!vis(el)) return; const r=el.getBoundingClientRect();
    if(r.right>vw+1.5 || r.left<-1.5) over.push({tag:el.tagName, cls:String(el.className||'').slice(0,40), left:Math.round(r.left), right:Math.round(r.right), w:Math.round(r.width), txt:String(el.textContent||'').trim().slice(0,30)});
    if(/^(BUTTON|A|INPUT|SELECT)$/.test(el.tagName) && (r.height<36 || r.width<36)) small.push({tag:el.tagName, txt:String(el.textContent||el.value||'').trim().slice(0,24), w:Math.round(r.width), h:Math.round(r.height)});
    const cs=getComputedStyle(el);
    if((cs.overflow==='hidden'||cs.overflowY==='hidden') && el.scrollHeight>el.clientHeight+3 && el.clientHeight>0 && el.children.length===0){
      clipped.push({tag:el.tagName, cls:String(el.className||'').slice(0,30), txt:String(el.textContent||'').trim().slice(0,40), ch:el.clientHeight, sh:el.scrollHeight});
    }
  });
  return { vw, vh, dpr:devicePixelRatio, scrollW:de.scrollWidth, clientW:de.clientWidth, scrollH:de.scrollHeight,
    hOverflow: de.scrollWidth - de.clientWidth, overflowCount: over.length, overflow: over.slice(0,10),
    smallCount: small.length, small: small.slice(0,10), clippedCount: clipped.length, clipped: clipped.slice(0,10),
    fontCairo: document.fonts ? document.fonts.check('16px Cairo') : null,
    title: document.title, hash: location.hash };
`;

async function main() {
  await CDP.waitEndpoint(ENDPOINT, 180000);
  const targets = await CDP.list(ENDPOINT);
  const main = targets.find(t => t.type === 'page' && !/devtools/.test(t.url || '')) || targets.find(t => t.type === 'page');
  if (!main) throw new Error('no page target: ' + JSON.stringify(targets).slice(0, 500));
  R.meta.target = { url: main.url, id: main.id };
  R.meta.browser = await CDP.version(ENDPOINT).then(v => v['User-Agent'] || '').catch(() => '');

  const cdp = new CDP(main.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  try { await cdp.send('Log.enable'); } catch (e) {}
  if (VIEWPORT) {
    const [w, h] = VIEWPORT.split('x').map(Number);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    R.meta.viewportOverride = VIEWPORT;
  }

  const cors = [
    { name: 'content-type', value: 'application/json' },
    { name: 'access-control-allow-origin', value: '*' },
    { name: 'access-control-allow-headers', value: '*' },
    { name: 'access-control-allow-methods', value: 'POST,OPTIONS' }
  ];
  cdp.on(m => {
    if (m.method === 'Runtime.consoleAPICalled') {
      const t = m.params.type;
      const txt = (m.params.args || []).map(a => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      if (t === 'error' || t === 'warning') R.consoleErrors.push({ type: t, text: txt.slice(0, 400) });
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      R.exceptions.push({ text: ((d.exception && (d.exception.description || d.exception.value)) || d.text || '').slice(0, 600) });
    } else if (m.method === 'Log.entryAdded') {
      const e = m.params.entry || {};
      if (e.level === 'error') R.logEntries.push({ text: (e.text || '').slice(0, 300), url: e.url });
    } else if (m.method === 'Fetch.requestPaused') {
      const { requestId, request } = m.params;
      if ((request.method || '') === 'OPTIONS') {
        cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors }).catch(() => {});
      } else {
        cdp.send('Fetch.fulfillRequest', {
          requestId, responseCode: 200, responseHeaders: cors,
          body: Buffer.from(JSON.stringify({ ok: true, status: 'active', serial: 'SHO-TEST-0001' })).toString('base64')
        }).catch(() => {});
      }
    }
  });
  // Only the licence *check* is stubbed: this device is not activated on the real licence server.
  try { await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*api/check*', requestStage: 'Request' }] }); }
  catch (e) { R.meta.fetchEnable = String(e.message); }

  async function ev(body) {
    const r = await cdp.send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(((d.exception && (d.exception.description || d.exception.value)) || d.text || 'eval error').toString().slice(0, 500));
    }
    return r.result ? r.result.value : undefined;
  }
  async function waitFor(cond, ms, label) {
    const t0 = Date.now();
    let last = '';
    while (Date.now() - t0 < (ms || 15000)) {
      try { if (await ev('return !!(' + cond + ')')) return true; } catch (e) { last = String(e.message); }
      await sleep(300);
    }
    throw new Error('timeout waiting for ' + (label || cond) + (last ? ' :: ' + last : ''));
  }
  async function shot(name) {
    const png = await cdp.sendT('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, 20000);
    fs.writeFileSync(path.join(OUT, name), Buffer.from(png.data, 'base64'));
    R.shots.push({ file: name });
    if (USE_ADB) {
      try {
        const b = execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 128 * 1024 * 1024 });
        fs.writeFileSync(path.join(OUT, 'dev-' + name), b);
        R.shots.push({ file: 'dev-' + name, source: 'adb-screencap' });
      } catch (e) { R.steps.push({ name: 'adb-shot:' + name, ok: false, error: String(e.message).slice(0, 200) }); }
    }
  }
  async function measure(name) {
    try { R.measures[name] = await ev(MEASURE); } catch (e) { R.measures[name] = { error: String(e.message) }; }
  }
  async function step(name, fn) {
    const t0 = Date.now();
    try { const v = await fn(); R.steps.push({ name, ok: true, ms: Date.now() - t0, note: v === undefined ? null : v }); }
    catch (e) { R.steps.push({ name, ok: false, ms: Date.now() - t0, error: String(e.message || e).slice(0, 600) }); }
    save();
  }
  async function stepShot(name, file, waitMs) {
    await step(name, async () => { await sleep(waitMs === undefined ? 600 : waitMs); await shot(file); await measure(file); return file; });
  }
  async function popupShot(file) {
    if (NO_POPUP) {
      try {
        const l = await CDP.list(ENDPOINT);
        const o = l.filter(t => t.type === 'page' && t.id !== main.id && !/devtools/.test(t.url || ''));
        for (const t of o) { try { await fetch(ENDPOINT + '/json/close/' + t.id); } catch (e) {} }
      } catch (e) {}
      return 'popup screenshot skipped on this platform (native print dialog blocks it)';
    }
    const list = await CDP.list(ENDPOINT);
    const other = list.filter(t => t.type === 'page' && t.id !== main.id && !/devtools/.test(t.url || ''));
    if (!other.length) return 'no popup target';
    const c2 = new CDP(other[0].webSocketDebuggerUrl);
    await c2.ready();
    await c2.send('Page.enable');
    await sleep(900);
    const png = await c2.sendT('Page.captureScreenshot', { format: 'png' }, 20000);
    fs.writeFileSync(path.join(OUT, file), Buffer.from(png.data, 'base64'));
    R.shots.push({ file });
    c2.close();
    try { await fetch(ENDPOINT + '/json/close/' + other[0].id); } catch (e) {}
    return other[0].url || 'about:blank';
  }
  const closeModal = () => ev("const x=document.querySelector('#modalRoot [data-x]'); if(x) x.click(); return 1");

  // ---------------- tour ----------------
  await step('open-app', async () => {
    await cdp.send('Page.navigate', { url: BASE });
    await sleep(1500);
    await waitFor("document.querySelector('#gate:not(.hidden)') || document.querySelector('#login:not(.hidden)') || document.querySelector('#app:not(.hidden)')", 45000, 'first screen');
    return await ev("const g=document.querySelector('#gate'); return g && !g.classList.contains('hidden') ? 'gate' : (document.querySelector('#login') && !document.querySelector('#login').classList.contains('hidden') ? 'login' : 'app');");
  });
  await stepShot('shot-01-first-screen', '01-first-screen.png', 1200);
  R.meta.deviceCode = await ev("return (document.querySelector('#gtDev')||{}).value || ''").catch(() => '');

  await step('seed-licence', async () => {
    const r = await ev(`
      const DEV='SHO-AAAA-BBBB-CCCC';
      const open=()=>new Promise((res,rej)=>{const q=indexedDB.open('gymfit_lic',1);q.onupgradeneeded=()=>q.result.createObjectStore('k');q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});
      const db=await open();
      await new Promise((res,rej)=>{const tx=db.transaction('k','readwrite');const o=tx.objectStore('k');
        o.put(DEV,'dev'); o.put({serial:'SHO-TEST-0001',device:DEV,ok:Date.now(),at:Date.now(),phone:'01000000000'},'lic');
        tx.oncomplete=res; tx.onerror=rej;});
      db.close();
      try{ localStorage.setItem('gym_dev', JSON.stringify(DEV)); }catch(e){}
      return 'seeded';
    `);
    await cdp.send('Page.navigate', { url: BASE });
    await sleep(1400);
    await waitFor("document.querySelector('#login') && !document.querySelector('#login').classList.contains('hidden')", 30000, 'login screen');
    return r;
  });
  await stepShot('shot-02-login', '02-login.png', 900);

  await step('login-as-owner', async () => {
    await ev(`
      const PINV=${JSON.stringify(PIN)};
      const btn=[...document.querySelectorAll('.lg-u')].find(b=>b.textContent.includes('إسلام طارق'));
      if(!btn) throw new Error('owner button not found: '+[...document.querySelectorAll('.lg-u')].map(b=>b.textContent.trim()).join(' | '));
      btn.click();
      await new Promise(r=>setTimeout(r,250));
      const pin=document.querySelector('#lgPin'); pin.value=PINV;
      document.querySelector('#lgGo').click();
      return true;
    `);
    await waitFor("document.querySelector('#app') && !document.querySelector('#app').classList.contains('hidden')", 15000, 'app shell');
    return await ev("return (document.querySelector('#lgErr')||{}).textContent || 'ok'");
  });
  await stepShot('shot-03-dashboard', '03-dashboard.png', 2200);

  await step('seed-demo-data', async () => {
    const r = await ev("window.App.demo(12,{silent:true}); window.UI.render(); return {members:DB.state.members.length, invoices:DB.state.invoices.length};");
    await sleep(1000);
    return r;
  });
  await stepShot('shot-04-dashboard-with-data', '04-dashboard-with-data.png', 900);

  await step('goto-members', async () => {
    await ev("location.hash='#/members'; return 1");
    await waitFor("document.querySelector('#view table, #view .tb, #view .emp')", 12000, 'members list');
    return true;
  });
  await stepShot('shot-05-members', '05-members.png', 700);

  await step('goto-pos', async () => {
    await ev("location.hash='#/pos'; return 1");
    await waitFor("document.querySelector('#posSearch')", 12000, 'pos screen');
    return true;
  });
  await stepShot('shot-06-pos', '06-pos.png', 800);

  await step('open-shift', async () => {
    const need = await ev("return !!document.querySelector('[data-openshift]')");
    if (!need) return 'shift already open';
    await ev("document.querySelector('[data-openshift]').click(); return 1");
    await waitFor("document.querySelector('#shGo')", 8000, 'open shift modal');
    await ev("document.querySelector('#shGo').click(); return 1");
    await sleep(900);
    await waitFor("!document.querySelector('#shGo')", 8000, 'modal closed');
    return 'opened';
  });

  await step('pos-pick-member', async () => {
    await ev("const q=document.querySelector('#posSearch'); q.value='GYM-'; q.dispatchEvent(new Event('input',{bubbles:true})); return 1");
    await waitFor("document.querySelector('[data-pick]')", 12000, 'search results');
    const n = await ev("return document.querySelectorAll('[data-pick]').length");
    await ev("document.querySelector('[data-pick]').click(); return 1");
    await sleep(800);
    return { results: n, member: await ev("return (document.querySelector('.pos-main .card b')||{}).textContent||''") };
  });

  await step('pos-add-service-to-cart', async () => {
    await ev("const b=document.querySelector('[data-svc=\"sv_group\"]'); if(!b) throw new Error('no svc button'); b.click(); return 1");
    await waitFor("document.querySelectorAll('#posCart table tr').length>0", 8000, 'cart row');
    return { rows: await ev("return document.querySelectorAll('#posCart table tr').length"), total: await ev("return (document.querySelector('#posTotal')||{}).textContent||''") };
  });
  await stepShot('shot-07-pos-cart', '07-pos-cart.png', 700);

  await step('pos-save-sale', async () => {
    const before = await ev("return DB.state.invoices.length");
    await ev("document.querySelector('#posSave').click(); return 1");
    await sleep(2000);
    const after = await ev("return DB.state.invoices.length");
    const toast = await ev("return [...document.querySelectorAll('#toastRoot .ts')].map(t=>t.textContent).join(' | ')");
    return { invoicesBefore: before, invoicesAfter: after, toast };
  });
  await step('shot-receipt-popup', async () => await popupShot('08-receipt-popup.png'));
  await stepShot('shot-09-pos-after-sale', '09-pos-after-sale.png', 1200);

  await step('pos-subscribe-modal', async () => {
    await ev("const q=document.querySelector('#posSearch'); q.value='GYM-'; q.dispatchEvent(new Event('input',{bubbles:true})); return 1");
    await waitFor("document.querySelector('[data-pick]')", 10000, 'search results again');
    await ev("document.querySelector('[data-pick]').click(); return 1");
    await sleep(700);
    await ev("document.querySelector('[data-pkg=\"pk_month\"]').click(); return 1");
    await waitFor("document.querySelector('#sGo')", 8000, 'subscribe modal');
    await sleep(600);
    await shot('10-subscribe-modal.png');
    await measure('10-subscribe-modal.png');
    const info = await ev("return {title:(document.querySelector('#modalRoot h3')||{}).textContent||'', total:[...document.querySelectorAll('#modalRoot .between')].map(r=>r.textContent.trim()).join(' | ')}");
    await closeModal();
    await sleep(400);
    return info;
  });

  await step('goto-invoices', async () => {
    await ev("location.hash='#/invoices'; return 1");
    await waitFor("document.querySelector('#view table, #view .tb, #view .emp')", 12000, 'invoices screen');
    return true;
  });
  await stepShot('shot-11-invoices', '11-invoices.png', 800);

  await step('goto-reports', async () => {
    await ev("location.hash='#/reports'; return 1");
    await waitFor("document.querySelector('[data-rep]')", 12000, 'reports screen');
    return true;
  });
  await stepShot('shot-12-reports', '12-reports.png', 800);

  await step('open-sales-report', async () => {
    await ev("document.querySelector('[data-rep]').click(); return 1");
    await sleep(1300);
    await waitFor("document.querySelector('#repBox')", 10000, 'report body');
    return await ev("return (document.querySelector('#repBox')||{}).textContent.slice(0,200)");
  });
  await stepShot('shot-13-report-detail', '13-report-detail.png', 900);

  await step('goto-card', async () => {
    const id = await ev("return (DB.state.members[0]||{}).id || ''");
    if (!id) throw new Error('no member for card');
    await ev("location.hash='#/card/" + id + "'; return 1");
    await waitFor("document.querySelector('#cardQr')", 12000, 'card screen');
    await sleep(900);
    return id;
  });
  await stepShot('shot-14-card', '14-card.png', 900);

  await step('selftest', async () => {
    const r = await ev("const r = window.App.selftest(); return r;");
    await sleep(600);
    await shot('15-selftest.png');
    return { pass: r && r.pass, fail: r && r.fail, fails: (r && r.log ? r.log.filter(l => l.indexOf('FAIL') === 0) : []) };
  });

  R.finishedAt = new Date().toISOString();
  R.summary = {
    steps: R.steps.length,
    failedSteps: R.steps.filter(s => !s.ok).map(s => s.name + ': ' + s.error),
    consoleErrors: R.consoleErrors.length,
    exceptions: R.exceptions.length
  };
  save();
  console.log(JSON.stringify(R.summary, null, 2));
  cdp.close();
}

main().catch(e => {
  R.fatal = String((e && e.stack) || e).slice(0, 2000);
  save();
  console.error('FATAL', e);
  process.exit(1);
});
