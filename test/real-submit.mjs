import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DoubaoBridge } from '../lib/index.js'
const port = 9339, profile = mkdtempSync(join(tmpdir(), 'db-submit-'))
const child = spawn('/usr/local/bin/chromium', ['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',`--remote-debugging-port=${port}`,`--user-data-dir=${profile}`,'https://www.doubao.com/chat/'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i=0;i<80;i++){try{const r=await fetch(`http://127.0.0.1:${port}/json/version`,{signal:AbortSignal.timeout(800)});if(r.ok)break}catch{}await sleep(250)}
const bridge = new DoubaoBridge({enabled:true,cdpPort:port,autoAttach:false,pollMs:1000,maxMessages:50,waitTimeoutMs:10000,selectors:{message:'',userMessage:'',input:'',send:''},debug:false}, ()=>{})
try {
  await bridge.attach(port)
  console.log('fill', await bridge.fill('豆包桥发送自检'))
  await sleep(400)
  console.log('submit', await bridge.submit())
  await sleep(2000)
  const info = await bridge.cdp.evaluate(`({url:location.href, text:(document.body.innerText||'').slice(0,300), dialogs:[...document.querySelectorAll('[role="dialog"], .login, [class*="login" i]')].map(e=>(e.innerText||'').slice(0,80))})`)
  console.log('after', JSON.stringify(info, null, 1).slice(0, 1200))
  console.log('snapshot', JSON.stringify((await bridge.refresh()).messages, null, 1).slice(0,800))
} catch (e) { console.error(e) } finally { await bridge.detach(); child.kill('SIGKILL'); try{rmSync(profile,{recursive:true,force:true})}catch{}; process.exit(0) }
