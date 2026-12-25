import { chromium } from 'playwright'
import { devices } from './server/devices.mjs'
import { createProxy } from './server/proxy.mjs'
import { ipContext, refresh } from './server/certificate.mjs'
import { connect as tlsConnect } from 'node:tls'
import { createServer } from 'node:http'
import { createHash, X509Certificate } from 'node:crypto'
import { createServer as tlsServer } from 'node:https'
import { createServer as tcpServer, connect } from 'node:net'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const path = resolve('extension')
const id = createHash('sha256').update(path, process.platform === 'win32' ? 'utf16le' : 'utf8')
  .digest('hex').slice(0,32).replace(/./g, c => String.fromCharCode(97 + parseInt(c,16)))
const profile = await mkdtemp(join(tmpdir(), 'domainroute-'))
const hits = []
function fixture(label) {
  return createServer((req, res) => {
    hits.push([label, req.headers.host])
    res.writeHead(200, {'Content-Type':'text/plain','Cache-Control':'no-store','Connection':'close'})
    res.end(label)
  })
}
const direct = fixture('direct')
const proxy = fixture('proxy')
const tls = tlsServer()
const origin = tlsServer()
let pin
let managed
const tunnels = []
let originConnections = 0
origin.on('connection',()=>originConnections++)
tls.on('request', (req,res) => res.end('tls-proxy'))
origin.on('request', (req,res) => res.end('tls-origin'))
tls.on('connect', (req, socket) => {
  if (req.url !== 'demo.test:' + origin.address().port) return socket.destroy()
  tunnels.push(req.url)
  const upstream = connect(origin.address().port,'127.0.0.1', () => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    socket.pipe(upstream).pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})
// A local SOCKS5 stub, never forwards traffic.
const socks = tcpServer(socket => {
  socket.on('error', () => {})
  socket.once('data', greeting => {
    if (greeting[0] !== 5) return socket.destroy()
    socket.write(Buffer.from([5,0]))
    socket.once('data', request => {
      if (request[3] !== 3 || request.subarray(5,5+request[4]).toString() !== 'demo.test')
        return socket.destroy()
      socket.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]))
      socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nsocks'))
    })
  })
})
const guard = readFileSync('DomainRoute.cmd','utf8').match(/^set "guard=([^"]+)"/m)[1].split(' ')
async function start(dir,guarded=true,extension=true) {
  return chromium.launchPersistentContext(dir, {
    channel:'chromium', headless:true, chromiumSandbox:true,
    args:[...(guarded ? guard : []),'--ignore-certificate-errors-spki-list=' + pin,
      ...(extension ? ['--disable-extensions-except=' + path, '--load-extension=' + path] : ['--disable-extensions']),
      '--host-resolver-rules=MAP *.test 127.0.0.1, EXCLUDE 127.0.0.1, MAP * ~NOTFOUND']
  })
}
let ctx
async function popup() {
  const ui = await ctx.newPage()
  await ui.goto('chrome-extension://' + id + '/popup.html')
  await ui.locator('#state').filter({hasNotText:'Перевірка'}).waitFor({timeout:5000})
  return ui
}
let count = 0
async function visit(host, expected) {
  const page = await ctx.newPage()
  const url = 'http://' + host + ':' + direct.address().port + '/test-' + (++count)
  try {
    const go = page.goto(url, {timeout:8000})
    if (expected === 'blocked') {
      await assert.rejects(go,/ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_SOCKS_CONNECTION_FAILED|ERR_BLOCKED_BY_CLIENT/)
      assert.ok(!hits.some(([way, name]) => way === 'direct' && name === new URL(url).host))
    } else {
      const response = await go
      assert.equal(await response.text(),expected)
    }
    console.log('OK', host, expected)
  } finally { await page.close() }
}
try {
  const openssl = process.env.OPENSSL || 'openssl'
  execFileSync(openssl, ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=demo.test','-addext','subjectAltName=DNS:demo.test,IP:127.0.0.1',
    '-keyout','temp.key','-out','temp.crt'], {cwd:profile,stdio:'ignore'})
  const cert = readFileSync(join(profile,'temp.crt'))
  const key = readFileSync(join(profile,'temp.key'))
  pin = createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64')
  for (const s of [tls,origin]) s.setSecureContext({key,cert})
  for (const s of [direct,proxy,tls,origin,socks]) {
    s.listen(0,'127.0.0.1')
    await once(s,'listening')
  }
  ctx = await start('',true,false)
  console.log('Chromium',ctx.browser()?.version())
  await visit('demo.test','blocked')
  await ctx.close()
  ctx = await start(profile)
  let ui = await popup()
  assert.equal(await ui.locator('#state').innerText(),'Вимкнено')
  await ui.selectOption('#type','PROXY')
  await ui.fill('#server','127.0.0.1')
  await ui.fill('#port',String(proxy.address().port))
  await ui.fill('#sites','demo.test, second.test')
  async function save() {
    await ui.click('button:first-of-type')
    await ui.locator('#note:not(:empty)').waitFor({timeout:4000})
    assert.match(await ui.locator('#note').innerText(),/Правила застосовано/)
  }
  await save()
  await visit('demo.test','proxy')
  await visit('api.demo.test','proxy')
  await visit('second.test','proxy')
  await visit('fakedemo.test','direct')
  await visit('demo.test.other.test','direct')
  await ui.fill('#sites','bad/path')
  await ui.click('button:first-of-type')
  assert.match(await ui.locator('#note').innerText(),/Вкажіть/)
  await visit('demo.test','proxy')
  await ctx.close()
  ctx = await start('',false)
  ui = await popup()
  assert.equal(await ui.inputValue('#sites'),'')
  await visit('demo.test','direct')
  await ctx.close()
  hits.length = 0
  ctx = await start(profile)
  // Keep the startup assertion strict but finish independent TLS checks first.
  let startupError
  try {
    try { await visit('demo.test','proxy') } catch (error) {
      if (!/ERR_BLOCKED_BY_CLIENT|ERR_PROXY_CONNECTION_FAILED/.test(error.message)) throw error
      console.log('Startup blocked safely')
    }
    assert.ok(!hits.some(([way]) => way === 'direct'))
  } catch (error) {
    startupError = error
    console.error('FAIL first navigation after browser restart:',error.message)
  }
  ui = await popup()
  await ui.getByText('Правила активні',{exact:true}).waitFor({timeout:5000})
  await visit('demo.test','proxy')
  assert.equal(await ui.inputValue('#sites'),'demo.test, second.test')
  await ui.uncheck('#sub')
  await save()
  await visit('api.demo.test','direct')
  await visit('demo.test','proxy')
  await ui.check('#all')
  await save()
  await visit('unlisted.test','proxy')
  await ui.uncheck('#all')
  await save()
  proxy.close()
  proxy.closeAllConnections()
  await once(proxy,'close')
  hits.length = 0
  await visit('demo.test','blocked')
  await visit('second.test','blocked')
  await visit('other.test','direct')
  for (let round=0;round<3;round++) {
    await ctx.close()
    hits.length = 0
    ctx = await start(profile)
    await visit('demo.test','blocked')
    ui = await popup()
    await ui.getByText('Правила активні',{exact:true}).waitFor({timeout:5000})
    await visit('demo.test','blocked')
  }
  console.log('OK 3 cold starts with offline proxy')
  for (const [type,server,expected] of [['SOCKS5',socks,'socks'],['HTTPS',tls,'tls-proxy']]) {
    await ui.selectOption('#type',type)
    await ui.fill('#port',String(server.address().port))
    await save()
    await visit('demo.test',expected)
  }
  const page = await ctx.newPage()
  const target = 'demo.test:' + origin.address().port
  const response = await page.goto('https://' + target, {timeout:8000})
  assert.equal(await response.text(),'tls-origin')
  assert.ok(tunnels.includes(target))
  console.log('OK HTTPS CONNECT')
  await page.close()
  const store = devices(profile)
  const bundle = Buffer.concat([cert,key])
  let approved = 0
  managed = createProxy(ipContext(bundle,'127.0.0.1'),store,async authority=>{
    assert.equal(authority,target)
    approved++
    return {host:'127.0.0.1',port:origin.address().port}
  })
  managed.listen(0,'127.0.0.1')
  await once(managed,'listening')
  const port = managed.address().port
  const laptop = store.add('laptop','127.0.0.1',port)
  const other = store.add('other','127.0.0.1',port)
  async function tunnel(device,ca=cert) {
    const socket = tlsConnect({host:'127.0.0.1',port,ca})
    socket.setTimeout(6000,()=>socket.destroy())
    await once(socket,'secureConnect')
    const auth = device ? 'Proxy-Authorization: Basic ' + Buffer.from(device.split('/').slice(-2).join(':')).toString('base64') + '\r\n' : ''
    socket.write('CONNECT '+target+' HTTP/1.1\r\nHost: '+target+'\r\n'+auth+'\r\n')
    const [reply] = await once(socket,'data')
    return {socket,status:Number(reply.toString().split(' ')[1])}
  }
  assert.equal((await tunnel()).status,407)
  const active = await tunnel(other)
  assert.equal(active.status,200)
  const closed = once(active.socket,'close',{signal:AbortSignal.timeout(4500)})
  store.revoke('other')
  await closed
  assert.equal((await tunnel(other)).status,407)
  console.log('OK active tunnel revocation and 407')
  await ui.fill('#device',laptop)
  await ui.check('#all')
  await save()
  const secure = await ctx.newPage()
  const secureResponse = await secure.goto('https://' + target + '/authenticated',{timeout:8000})
  assert.equal(await secureResponse.text(),'tls-origin')
  assert.equal(secureResponse.serverAddr && (await secureResponse.serverAddr()).port,port)
  console.log('OK Chrome authenticated DomainRoute tunnel')
  await secure.close()
  const rounds = Number(process.env.STARTUP_ROUNDS || 3)
  assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 100)
  for (let round=0;round<rounds;round++) {
    await ctx.close()
    const before = originConnections
    const beforeApproved = approved
    ctx = await start(profile)
    const first = await ctx.newPage()
    try {
      const response = await first.goto('https://' + target + '/cold-' + round,{timeout:8000})
      assert.equal((await response.serverAddr()).port,port)
      assert.equal(await response.text(),'tls-origin')
    } catch (error) {
      if (!/ERR_BLOCKED_BY_CLIENT|ERR_PROXY_CONNECTION_FAILED/.test(error.message)) throw error
    }
    assert.ok(originConnections-before <= approved-beforeApproved,'Unexpected direct TLS connection at startup')
    await first.close()
    ui = await popup()
    await ui.getByText('Усі сайти',{exact:true}).waitFor({timeout:5000})
    const ready = await ctx.newPage()
    const ok = await ready.goto('https://' + target + '/ready-' + round,{timeout:8000})
    assert.equal((await ok.serverAddr()).port,port)
    assert.equal(await ok.text(),'tls-origin')
    await ready.close()
    assert.ok(originConnections-before <= approved-beforeApproved,'Unexpected direct TLS connection after startup')
    console.log('OK guarded HTTPS restart',round+1)
  }
  const held = await tunnel(laptop)
  execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','2',
    '-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1',
    '-keyout','renew.key','-out','renew.crt'],{cwd:profile,stdio:'ignore'})
  const nextCert = readFileSync(join(profile,'renew.crt'))
  const next = Buffer.concat([nextCert,readFileSync(join(profile,'renew.key'))])
  assert.throws(()=>refresh(managed,bundle,next,'127.0.0.2'))
  assert.throws(()=>refresh(managed,bundle,Buffer.concat([nextCert,key]),'127.0.0.1'))
  assert.equal((await tunnel()).status,407)
  assert.equal(refresh(managed,bundle,next,'127.0.0.1'),next)
  const renewed = await tunnel(laptop,nextCert)
  assert.equal(renewed.status,200)
  assert.equal(renewed.socket.getPeerCertificate().fingerprint256,new X509Certificate(nextCert).fingerprint256)
  assert.equal(held.socket.destroyed,false)
  held.socket.destroy()
  renewed.socket.destroy()
  console.log('OK IP certificate rotation, rejected mismatched IP/key, active tunnel retained')
  store.revoke('laptop')
  await ui.click('#off')
  await ui.getByText('Вимкнено',{exact:true}).waitFor({timeout:3000})
  hits.length = 0
  await visit('demo.test','blocked')
  if (startupError) throw startupError
  console.log('Passed',count,'navigation checks')
} finally {
  managed?.close()
  for (const s of [direct,proxy,tls,origin,socks]) { s.close(); s.closeAllConnections?.() }
  await ctx?.close()
  await rm(profile, {recursive:true, force:true, maxRetries:5})
}
