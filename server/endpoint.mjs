import {networkInterfaces} from 'node:os'
import {pathToFileURL} from 'node:url'
import {publicIPv4} from './proxy.mjs'

export function endpoint(value, interfaces = networkInterfaces()) {
  if (value === 'auto') {
    const ips = new Set(Object.values(interfaces).flat().filter(i =>
      !i.internal && publicIPv4(i.address)).map(i => i.address))
    if (ips.size !== 1) throw Error('Specify one public IPv4 explicitly (NAT, multiple or no public interfaces).')
    return [...ips][0]
  }
  if (publicIPv4(value)) return value
  if (value.length <= 253 && /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value))
    return value
  throw Error('Expected auto, a public IPv4 or a lowercase hostname.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(endpoint(process.argv[2])) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
