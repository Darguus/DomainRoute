import {readFileSync} from 'node:fs'
import {devices} from './devices.mjs'

const store = devices('/etc/domainroute/devices')
const [action,id] = process.argv.slice(2)
process.umask(0o027)
try {
  if (action === 'add') {
    if (!process.stdout.isTTY) throw Error('Display the key in an interactive terminal only')
    console.log(store.add(id,readFileSync('/etc/domainroute/host','utf8').trim()))
  } else if (action === 'list') console.log(store.list().join('\n'))
  else if (action === 'revoke') {
    store.revoke(id)
    console.log('Revoked. Existing tunnels will close within 2 seconds.')
  } else throw Error('Usage: domainroute add NAME | list | revoke NAME')
} catch (e) {
  console.error(e.code || e.message)
  process.exitCode = 1
}
