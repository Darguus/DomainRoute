import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {build} from './extension/routes.mjs'

const base = {type:'HTTPS', server:'proxy.example.org', port:'443', sites:'Example.com, example.org', sub:true}
function route(overrides = {}) {
  const {pacScript} = build({...base, ...overrides})
  assert.equal(pacScript.mandatory, true)
  return vm.runInNewContext(pacScript.data + '; FindProxyForURL')
}
const proxy = 'HTTPS proxy.example.org:443'
test('all-site mode has no direct fallback or domain exclusions',()=>{
  const find = route({all:true,sites:''})
  for (const host of ['example.com','static.other.test','198.51.100.1']) assert.equal(find('',host),proxy)
  assert.ok(!build({...base,all:true}).pacScript.data.includes('DIRECT'))
})
test('domain boundaries', () => {
  const find = route()
  for (const host of ['example.com', 'EXAMPLE.COM.', 'a.b.example.org']) assert.equal(find('',host),proxy)
  for (const host of ['fakeexample.com', 'example.com.evil.org', 'example.net']) assert.equal(find('',host),'DIRECT')
})
test('exact only', () => assert.equal(route({sub:false})('', 'a.example.com'),'DIRECT'))
test('international domain', () => assert.equal(route({sites:'https://приклад.ua/'})('',new URL('https://приклад.ua').hostname),proxy))
test('local SOCKS5', () => assert.equal(route({type:'SOCKS5',server:'127.0.0.1',port:'1080'})('', 'example.org'),'SOCKS5 127.0.0.1:1080'))
test('reject malformed settings', () => {
  for (const patch of [{sites:''},{sites:'*.example.com'},{sites:'example.org/path'},{server:'user:pass@host'},{type:'DIRECT'},{port:'0'},{port:'65536'}]) assert.throws(() => route(patch))
})
