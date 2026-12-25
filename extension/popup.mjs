import {build} from './routes.mjs'

const el = id => document.getElementById(id)
const keys = ['type','server','port','sites']
const form = document.querySelector('form')
const note = el('note')
const submit = form.querySelector('button')

async function refresh(load = false) {
  const {config,enabled} = await chrome.storage.local.get(['config','enabled'])
  if (load && config) {
    for (const key of keys) el(key).value = config[key]
    el('sub').checked = config.sub
  }
  const state = await chrome.proxy.settings.get({incognito:false})
  const owned = state.levelOfControl === 'controlled_by_this_extension'
  const locked = !owned && state.levelOfControl !== 'controllable_by_this_extension'
  const blocked = (await chrome.declarativeNetRequest.getDynamicRules()).length > 0
  const open = (await chrome.declarativeNetRequest.getSessionRules()).length > 0
  const active = enabled && owned && blocked && open &&
    state.value.pacScript?.data === build(config).pacScript.data
  el('state').textContent = active ? 'Правила активні' : blocked && !open ? 'Заблоковано' :
    enabled || owned || blocked ? 'Перевірте правила' : locked ? 'Керування недоступне' : 'Вимкнено'
  el('off').disabled = !(enabled || owned || blocked)
  submit.disabled = locked
}

async function change(action) {
  submit.disabled = el('off').disabled = true
  note.textContent = ''
  try {
    const config = {sub:el('sub').checked}
    for (const key of keys) config[key] = el(key).value
    if (action === 'enable') build(config)
    const result = await chrome.runtime.sendMessage({action,config})
    if (!result?.ok) throw Error(result?.error || 'Не вдалося змінити правила.')
    note.textContent = action === 'enable' ? 'Правила застосовано. Доступність сервера та IP не перевірено.' :
      'Chrome використовує попередні налаштування мережі.'
  } catch (error) { note.textContent = error.message }
  await refresh()
}

form.onsubmit = event => { event.preventDefault(); change('enable') }
el('off').onclick = () => change('off')
chrome.proxy.settings.onChange.addListener(() => refresh())
chrome.runtime.onMessage.addListener(msg => {
  if (msg.action === 'stateChanged') refresh()
})
refresh(true).catch(error => { note.textContent = error.message })
