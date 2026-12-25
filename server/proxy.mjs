import {createServer} from 'node:https'
import {BlockList,connect,isIPv4} from 'node:net'
import {resolve4} from 'node:dns/promises'

const reserved = new BlockList()
for (const range of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8',
  '169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24',
  '192.168.0.0/16','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24',
  '224.0.0.0/4','240.0.0.0/4','168.63.129.16/32']) {
  const [address,bits] = range.split('/')
  reserved.addSubnet(address,Number(bits))
}
export const publicIPv4 = ip => isIPv4(ip) && !reserved.check(ip)
export async function destination(authority, lookup=resolve4) {
  const m = /^([a-z0-9-]+(?:\.[a-z0-9-]+)+):443$/i.exec(authority)
  if (!m || m[1].length > 253 || !/[a-z]/i.test(m[1].split('.').at(-1))) throw Error('Denied')
  const addresses = await lookup(m[1] + '.')
  if (!addresses.length || addresses.some(ip=>!publicIPv4(ip))) throw Error('Denied')
  return {host:addresses[0],port:443}
}

export function createProxy(tls,store,route=destination) {
  const server = createServer({...tls,minVersion:'TLSv1.2',handshakeTimeout:10000,
    headersTimeout:15000,requestTimeout:20000}, (_,res) => {
    res.writeHead(403,{connection:'close'}).end()
  })
  server.maxConnections = 512
  server.on('connect',async (req,client,head) => {
    const deny = code => client.end('HTTP/1.1 ' + code + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    client.on('error',()=>client.destroy())
    client.setTimeout(15000,()=>client.destroy())
    const auth = req.headers['proxy-authorization']
    if (!store.verify(auth)) return deny('407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="DomainRoute"')
    let target
    try { target = await route(req.url) } catch { return deny('403 Forbidden') }
    if (client.destroyed || !store.verify(auth)) return client.destroy()
    const peer = connect(target)
    const timer = setInterval(()=>{
      if (!store.verify(auth)) client.destroy()
    },2000)
    client.on('close',()=>{clearInterval(timer);peer.destroy()})
    peer.on('error',()=>client.destroy())
    peer.on('close',()=>client.destroy())
    peer.once('connect',()=>{
      client.setTimeout(300000)
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) peer.write(head)
      client.pipe(peer).pipe(client)
    })
  })
  return server
}
