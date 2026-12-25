function hostOf(input, server) {
  let value = input.trim()
  if (!server) value = value.replace(/^https?:\/\//i, '').replace(/\/$/, '')
  if (!value || /[\s\\/@#%:?*]/.test(value)) throw Error('Вкажіть лише домен або IP без порту, шляху чи пароля.')
  const host = new URL('https://' + value).hostname.replace(/\.$/, '')
  const labels = host.split('.')
  if (host.length > 253 || labels.some(x => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))
      || (!server && labels.length < 2)) throw Error('Перевірте адресу домену або сервера.')
  if (/^[\d.]+$/.test(host) && value.replace(/\.$/, '') !== host) throw Error('Вкажіть повну IPv4-адресу.')
  return host
}

export function targets(sites) {
  const domains = [...new Set(sites.split(/[\s,]+/).filter(Boolean).map(s => hostOf(s, false)))]
  if (!domains.length || domains.length > 100) throw Error('Додайте від 1 до 100 доменів.')
  return domains
}

export function build({type, server, port, sites, sub, all}) {
  if (!['HTTPS', 'SOCKS5', 'PROXY'].includes(type)) throw Error('Невідомий тип проксі.')
  if (!/^\d{1,5}$/.test(port) || +port < 1 || +port > 65535) throw Error('Порт має бути від 1 до 65535.')
  const proxy = type + ' ' + hostOf(server, true) + ':' + Number(port)
  if (all === true) {
    const data = 'function FindProxyForURL(url, host) { return ' + JSON.stringify(proxy) + '; }'
    return {mode:'pac_script',pacScript:{mandatory:true,data}}
  }
  const domains = targets(sites)
  const data = [
    'function FindProxyForURL(url, host) {',
    '  host = host.toLowerCase().replace(/\\.$/, "");',
    '  var domains = ' + JSON.stringify(domains) + ';',
    '  for (var i = 0; i < domains.length; i++) {',
    '    var d = domains[i];',
    '    if (host === d' + (sub ? ' || host.slice(-d.length - 1) === "." + d' : '') + ') return ' + JSON.stringify(proxy) + ';',
    '  }',
    '  return "DIRECT";',
    '}'
  ].join('\n')
  return {mode: 'pac_script', pacScript: {mandatory: true, data}}
}
