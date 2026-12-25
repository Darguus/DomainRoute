import {readFileSync} from 'node:fs'
import {createProxy} from './proxy.mjs'
import {devices} from './devices.mjs'

const tls = {
  key:readFileSync('/etc/domainroute/key.pem'),
  cert:readFileSync('/etc/domainroute/cert.pem')
}
createProxy(tls,devices('/etc/domainroute/devices')).listen(8443,'0.0.0.0')
