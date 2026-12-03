export function planDesktopCallback(config, bindings) {
  const next = structuredClone(config);
  const edits = [];
  if (bindings?.schemaVersion !== 1 || !bindings.accounts) throw Error('Invalid ingress bindings');
  for (const [accountId, binding] of Object.entries(bindings.accounts)) {
    if (!/^[\w-]+$/u.test(accountId) || typeof binding.secret !== 'string' || binding.secret.length < 32) throw Error('Invalid callback binding');
    const bots = (next.bots ?? []).filter(bot => String(bot.bot?.QQID) === binding.selfId);
    if (bots.length !== 1) throw Error('Desktop bot identity is missing or ambiguous');
    const clients = (bots[0].connect?.httpClients ?? []).filter(client => {
      try {
        const u = new URL(client.url);
        return client.enable === true && u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname)
          && u.port === '9527' && !u.username && !u.password && !u.search && !u.hash
          && [`/self/api/qq/onebot/${accountId}`, `/qq/onebot/${accountId}`].includes(u.pathname);
      } catch { return false; }
    });
    if (clients.length !== 1) throw Error('Desktop callback is missing or ambiguous');
    if (clients[0].token !== binding.secret) { clients[0].token = binding.secret; edits.push({ field: 'callback-token' }); }
  }
  return { config: next, edits };
}
