export function parseDevice(key) {
  const m = /^domainroute:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+):([1-9]\d{0,4})\/([a-z0-9][a-z0-9_-]{0,31})\/([a-zA-Z0-9_-]{43})$/.exec(key)
  if (!m || +m[2]>65535 || new URL('https://'+m[1]).hostname !== m[1])
    throw Error('Перевірте ключ DomainRoute.')
  return {server:m[1],port:m[2],username:m[3],password:m[4]}
}
export function credentials(event,config) {
  if (!config?.device || config.type !== 'HTTPS' || !event.isProxy ||
      event.realm !== 'DomainRoute' || event.scheme !== 'basic') return
  const d = parseDevice(config.device)
  if (config.server !== d.server || config.port !== d.port ||
      event.challenger.host !== d.server || event.challenger.port !== +d.port) return
  return {username:d.username,password:d.password}
}
