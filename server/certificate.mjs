import {X509Certificate} from 'node:crypto'
import {createSecureContext} from 'node:tls'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export function ipContext(bundle, ip) {
  const cert = new X509Certificate(bundle)
  if (!cert.checkIP(ip) || !(Date.parse(cert.validFrom) <= Date.now() && Date.now() < Date.parse(cert.validTo)))
    throw Error('Certificate is expired, not yet valid, or issued for another IP')
  const options = {cert:bundle,key:bundle,minVersion:'TLSv1.2'}
  createSecureContext(options) // reject an invalid or mismatched private key
  return options
}

export function refresh(server, current, next, ip) {
  if (current.equals(next)) return current
  server.setSecureContext(ipContext(next,ip))
  return next
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  ipContext(readFileSync(process.argv[2]),process.argv[3])
