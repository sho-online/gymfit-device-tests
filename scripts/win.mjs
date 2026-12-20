import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CDP } from './cdp.mjs';

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const EP = 'http://127.0.0.1:9222';

async function tryLaunch(headless) {
  const prof = path.join(os.tmpdir(), 'edge-gym-' + Date.now());
  fs.mkdirSync(prof, { recursive: true });
  const args = [
    '--remote-debugging-port=9222',
    '--user-data-dir=' + prof,
    '--window-size=1440,960',
    '--window-position=0,0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeFirstRunExperience,msImplicitSignin',
    '--force-device-scale-factor=1',
    '--remote-allow-origins=*'
  ];
  if (headless) args.push('--headless=new');
  args.push('about:blank');
  console.log('launching edge headless=' + headless + ' from ' + EDGE);
  const p = spawn(EDGE, args, { detached: false, stdio: 'ignore' });
  p.on('error', e => console.error('spawn error', e.message));
  try {
    await CDP.waitEndpoint(EP, headless ? 45000 : 30000);
    const v = await CDP.version(EP);
    console.log('CDP up: ' + JSON.stringify(v));
    return p;
  } catch (e) {
    console.error('launch failed (headless=' + headless + '): ' + e.message);
    try { p.kill(); } catch (e2) {}
    throw e;
  }
}

let proc;
try { proc = await tryLaunch(false); }
catch (e) { proc = await tryLaunch(true); }
console.log('ready');
const { spawnSync } = await import('node:child_process');
const r = spawnSync(process.execPath, ['scripts/run.mjs', '--url=https://gym-fit.nada3tia-1100.workers.dev/', '--out=out', '--label=windows', '--viewport=1440x900', '--no-popup'], { stdio: 'inherit' });
try { proc.kill(); } catch (e) {}
process.exit(r.status === null ? 1 : r.status);
