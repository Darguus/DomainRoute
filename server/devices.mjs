import {randomBytes, createHash, timingSafeEqual} from 'node:crypto'
import {readFileSync, writeFileSync, unlinkSync, readdirSync} from 'node:fs'
import {join} from 'node:path'

const digest = token => createHash('sha256').update(token).digest()
export function devices(dir) {
  function file(id) {
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id || '')) throw Error('Invalid device name')
    return join(dir,id + '.sha256')
  }
  return {
    add(id,host,port=8443) {
      const token = randomBytes(32).toString('base64url')
      writeFileSync(file(id),digest(token),{flag:'wx',mode:0o640})
      return 'domainroute://' + host + ':' + port + '/' + id + '/' + token
    },
    revoke(id) { unlinkSync(file(id)) },
    list() { return readdirSync(dir).filter(x=>x.endsWith('.sha256')).map(x=>x.slice(0,-7)).sort() },
    verify(header) {
      if (!/^Basic [a-zA-Z0-9+/=]{1,128}$/i.test(header || '')) return
      const value = Buffer.from(header.slice(6),'base64').toString()
      const m = /^([a-z0-9][a-z0-9_-]{0,31}):([\w-]{43})$/.exec(value)
      if (!m) return
      try {
        if (timingSafeEqual(readFileSync(file(m[1])),digest(m[2]))) return m[1]
      } catch { /* unknown or revoked */ }
    }
  }
}
