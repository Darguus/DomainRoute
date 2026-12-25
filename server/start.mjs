import {readFileSync} from 'node:fs'
import {createProxy} from './proxy.mjs'
import {devices} from './devices.mjs'
import {ipContext,refresh} from './certificate.mjs'
import {isIPv4} from 'node:net'

const host = readFileSync('/etc/domainroute/host','utf8').trim()
const load = () => readFileSync('/etc/domainroute/bundle.pem')
let bundle = isIPv4(host) && load()
const tls = bundle ? ipContext(bundle,host) : {
  key:readFileSync('/etc/domainroute/key.pem'),
  cert:readFileSync('/etc/domainroute/cert.pem')
}
const server = createProxy(tls,devices('/etc/domainroute/devices'))
server.listen(8443,'0.0.0.0')
if (bundle) setInterval(()=>{
  try { bundle = refresh(server,bundle,load(),host) }
  catch { console.error('IP certificate reload failed. Keeping previous TLS context.') }
},30000).unref()
