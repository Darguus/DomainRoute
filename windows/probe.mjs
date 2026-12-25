// Non-elevated test only. The documentation address is outside the allowed
// range. No login, real proxy or regular browser profile is used.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const id = process.argv[2]
assert.match(id,/^[0-9a-f-]{36}$/)
const chrome = join(process.env.ProgramFiles,'DomainRoute-Test-'+id,'chrome.exe')
const profile = await mkdtemp(join(tmpdir(),'domainroute-firewall-'))
const file = join(profile,'netlog.json')
try {
  await promisify(execFile)(chrome,[
    '--user-data-dir='+profile,'--headless','--dump-dom','--no-first-run',
    '--disable-background-networking','--disable-extensions','--no-proxy-server',
    '--disable-quic','--host-resolver-rules=EXCLUDE 192.0.2.1, MAP * ~NOTFOUND',
    '--log-net-log='+file,'https://192.0.2.1/'
  ],{windowsHide:true,timeout:15000,maxBuffer:4000000})
  const {events,constants} = JSON.parse(await readFile(file,'utf8'))
  const errors = new Set(events.map(e=>e.params?.net_error).filter(Number.isInteger))
  console.log('Network errors:',Object.entries(constants.netError).filter(([,n])=>errors.has(n)).map(([k])=>k))
  const attempts = events.filter(e=>e.type===constants.logEventTypes.TCP_CONNECT_ATTEMPT &&
    e.params?.address === '192.0.2.1:443')
  assert.ok(attempts.length,'Missing direct TCP attempt')
  const urls = events.filter(e=>e.params?.url === 'https://192.0.2.1/')
  const denied = e=>e.params?.os_error===10013 || (Number.isInteger(e.params?.net_error) &&
    [constants.netError.ERR_NETWORK_ACCESS_DENIED,constants.netError.ERR_ACCESS_DENIED].includes(e.params.net_error))
  for (const e of events.filter(e=>denied(e) || attempts.some(a=>a.source.id===e.source.id))) {
    console.log('source',e.source.id,'event',e.type,'phase',e.phase,'os',e.params?.os_error,'net',e.params?.net_error)
  }
  assert.ok(urls.some(u=>events.some(e=>e.source.id===u.source.id && denied(e))),
    'No network denial for the test URL')
  for (const attempt of attempts) {
    assert.ok(events.some(e=>e.source.id===attempt.source.id && denied(e)),
      'No Windows network access denial on the TCP socket')
  }
  console.log('PASS: Windows blocked direct TCP in isolated Chrome without the extension')
} finally { await rm(profile,{force:true,recursive:true,maxRetries:6}) }
