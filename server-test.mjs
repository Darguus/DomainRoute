import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {devices} from './server/devices.mjs'
import {destination} from './server/proxy.mjs'
import {parseDevice,credentials} from './extension/device.mjs'

test('independent devices, duplicate protection, rotation and revocation',t=>{
  const dir = mkdtempSync(join(tmpdir(),'domainroute-keys-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const db = devices(dir)
  const issue = name=>parseDevice(db.add(name,'proxy.example.org'))
  const header = d=>'Basic '+Buffer.from(d.username+':'+d.password).toString('base64')
  const a = issue('first'), b = issue('second')
  assert.notEqual(a.password,b.password)
  assert.deepEqual(db.list(),['first','second'])
  assert.equal(readFileSync(join(dir,'first.sha256')).length,32)
  assert.throws(()=>issue('first'))
  assert.throws(()=>issue('../test'))
  assert.equal(db.verify(header(a)),'first')
  assert.equal(db.verify(header({...a,password:b.password})),undefined)
  db.revoke('first')
  assert.equal(db.verify(header(a)),undefined)
  assert.equal(db.verify(header(b)),'second')
  assert.notEqual(issue('first').password,a.password)
  assert.equal(db.verify(header(a)),undefined)
})
test('credentials are scoped to the configured proxy challenge',()=>{
  const device = 'domainroute://proxy.example.org:8443/test/'+'x'.repeat(43)
  const cfg = {device,type:'HTTPS',server:'proxy.example.org',port:'8443'}
  const req = {isProxy:true,realm:'DomainRoute',scheme:'basic',challenger:{host:cfg.server,port:8443}}
  assert.equal(credentials(req,cfg).username,'test')
  for (const change of [{isProxy:false},{realm:'else'},{scheme:'digest'},
    {challenger:{host:'other.example.org',port:8443}},{challenger:{host:cfg.server,port:443}}])
    assert.equal(credentials({...req,...change},cfg),undefined)
  assert.equal(credentials(req,{...cfg,type:'PROXY'}),undefined)
  assert.throws(()=>parseDevice(device+'?extra'))
})
test('only public IPv4 destinations on port 443',async()=>{
  for (const ip of ['127.0.0.1','169.254.169.254','172.31.0.1','10.0.0.1','192.168.10.1','100.64.0.1','::1']) {
    await assert.rejects(destination('demo.test:443',async()=>['1.1.1.1',ip]))
  }
  for (const host of ['localhost:443','demo.test:22','1.2.3.4:443','user@demo.test:443'])
    await assert.rejects(destination(host,async()=>['1.1.1.1']))
  assert.deepEqual(await destination('demo.test:443',async()=>['1.1.1.1']),{host:'1.1.1.1',port:443})
})
