import {build, targets} from './routes.mjs'
import {credentials} from './device.mjs'

const proxy = chrome.proxy.settings
const rules = chrome.declarativeNetRequest
const storage = chrome.storage.local
storage.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
const attempts = new Set()
async function authenticate(event) {
  if (!event.isProxy) return {}
  const {config,enabled} = await storage.get(['config','enabled'])
  if (!enabled || !config?.device) return {}
  const authCredentials = credentials(event,config)
  if (!authCredentials || attempts.has(event.requestId) ||
      !matches(await current(),build(config))) return {cancel:true}
  attempts.add(event.requestId)
  setTimeout(()=>attempts.delete(event.requestId),60000)
  return {authCredentials}
}
chrome.webRequest.onAuthRequired.addListener((event,reply)=>{
  authenticate(event).then(reply,()=>reply({cancel:true}))
},{urls:['<all_urls>']},['asyncBlocking'])
const owned = 'controlled_by_this_extension'
const current = () => proxy.get({incognito:false})
const matches = (state,value) => state.levelOfControl === owned &&
  state.value.mode === value.mode && state.value.pacScript?.mandatory === true &&
  state.value.pacScript.data === value.pacScript.data

// Persistent block survives browser restarts. Only this session may override it.
function rule(config, allow) {
  const condition = {resourceTypes:Object.values(rules.ResourceType)}
  if (config.all !== true) condition.requestDomains = targets(config.sites)
  else condition.regexFilter = '^(https?|wss?)://'
  return {id:1, priority:allow ? 2 : 1, action:{type:allow ? 'allow' : 'block'}, condition}
}
const gate = config => rules.updateSessionRules({removeRuleIds:[1],addRules:config ? [rule(config,true)] : []})
const protect = config => rules.updateDynamicRules({removeRuleIds:[1],addRules:config ? [rule(config,false)] : []})

async function enable(config) {
  const value = build(config)
  await gate(null)
  await protect(config)
  await storage.set({config, enabled:true})
  const state = await current()
  if (!matches(state,value)) {
    if (![owned,'controllable_by_this_extension'].includes(state.levelOfControl))
      throw Error('Проксі контролює інше розширення або політика Chrome.')
    await proxy.set({value,scope:'regular'})
  }
  if (!matches(await current(),value)) throw Error('Chrome не підтвердив правила.')
  await gate(config)
}

async function handle({action,config}) {
  if (action === 'enable') return enable(config)
  if (action === 'off') {
    await gate(null)
    await storage.set({enabled:false})
    await proxy.clear({scope:'regular'})
    return protect(null)
  }
  const saved = await storage.get(['config','enabled'])
  if (!saved.enabled) return
  if (action === 'restore') return enable(saved.config)
  if (!matches(await current(),build(saved.config))) await gate(null)
}

let queue = Promise.resolve()
function schedule(message) {
  const result = queue.then(() => handle(message))
  queue = result.catch(error => console.warn(error.message))
  queue.then(() => chrome.runtime.sendMessage({action:'stateChanged'}).catch(() => {}))
  return result
}
chrome.runtime.onStartup.addListener(() => schedule({action:'restore'}))
chrome.runtime.onInstalled.addListener(() => schedule({action:'restore'}))
proxy.onChange.addListener(() => schedule({action:'check'}))
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !['enable','off'].includes(msg.action)) return
  schedule(msg).then(() => reply({ok:true}), error => reply({error:error.message}))
  return true
})
