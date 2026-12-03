// Exchange the local launch token without printing it or opening a token URL.
import fs from 'node:fs/promises';
const log = await fs.readFile('companion/app/logs/dsh.out.log', 'utf8');
const addresses = [...log.matchAll(/http:\/\/127\.0\.0\.1:3081\/?\?[^\s\x1b]+/gu)];
if (!addresses.length) throw Error('Local launch URL not found');
const response = await fetch(addresses.at(-1)[0], { redirect: 'manual' });
const header = response.headers.get('set-cookie');
if (!header) throw Error('Local session exchange failed');
const first = header.split(';')[0], index = first.indexOf('=');
const state = { cookies: [{ name: first.slice(0, index), value: first.slice(index + 1), domain: '127.0.0.1',
  path: '/', httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] };
await fs.writeFile('companion/app/work/voice-switch-browser-auth.json', JSON.stringify(state), { mode: 0o600 });
console.log('Local browser session prepared; token and cookie values withheld.');
