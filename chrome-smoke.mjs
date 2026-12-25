// Optional Windows smoke test with the installed Chrome, no extension or user profile.
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {once} from 'node:events'
import {existsSync,readFileSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const chrome = ['ProgramFiles','ProgramFiles(x86)','LOCALAPPDATA'].map(key=>process.env[key])
  .filter(Boolean).map(root=>join(root,'Google','Chrome','Application','chrome.exe')).find(existsSync)
assert.ok(chrome,'Requires Google Chrome for Windows')
const guard = readFileSync('DomainRoute.cmd','utf8').match(/^set "guard=([^"]+)"/m)[1].split(' ')
let hits = 0
const site = createServer((req,res)=>{
  hits++
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'})
  res.end('<title>DIRECT_CONTROL</title>')
})
site.listen(0,'127.0.0.1')
await once(site,'listening')
try {
  for (const guarded of [false,true]) {
    const dir = await mkdtemp(join(tmpdir(),'domainroute-smoke-'))
    try {
      hits = 0
      const log = join(dir,'test-netlog.json')
      const {stdout} = await promisify(execFile)(chrome,[
        '--log-net-log='+log,
        '--headless','--dump-dom','--disable-extensions','--disable-background-networking',
        '--user-data-dir='+dir,'--host-resolver-rules=MAP test.domainroute.test 127.0.0.1, EXCLUDE 127.0.0.1, MAP * ~NOTFOUND',
        ...(guarded ? guard : ['--no-proxy-server','--no-first-run']),
        'http://test.domainroute.test:'+site.address().port+'/'
      ],{timeout:30000,windowsHide:true,maxBuffer:4000000})
      if (guarded) {
        assert.equal(hits,0)
        const {events,constants} = JSON.parse(readFileSync(log,'utf8'))
        assert.ok(events.some(e=>e.params?.url?.startsWith('http://test.domainroute.test:')))
        assert.ok(events.some(e=>e.params?.net_error === constants.netError.ERR_PROXY_CONNECTION_FAILED &&
          typeof e.params.net_error === 'number'),'Expected a failed proxy connection')
      } else {
        assert.ok(hits>0)
        assert.match(stdout,/DIRECT_CONTROL/)
      }
      console.log(guarded ? 'Guarded startup' : 'Local control',hits,'requests reaching origin')
    } finally { await rm(dir,{recursive:true,force:true,maxRetries:8}) }
  }
} finally { site.close(); site.closeAllConnections() }
