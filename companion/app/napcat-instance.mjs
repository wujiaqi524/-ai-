import { execFileSync } from 'node:child_process';

// Identify WebUI by the process owning the bot API, not by the first open port.
export function resolveNapcatWebuiPort({ configuredPort, apiPort = 3000,
  readListeners = () => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'ConvertTo-Json -Compress -InputObject @(Get-NetTCPConnection -State Listen | Select-Object LocalPort,OwningProcess)'],
  { encoding: 'utf8', windowsHide: true, timeout: 10000 }).replace(/^\uFEFF/u, '')),
} = {}) {
  if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65535) throw Error('Invalid WebUI port');
  const rows = readListeners();
  const owners = [...new Set(rows.filter(row => row.LocalPort === apiPort).map(row => row.OwningProcess))];
  if (owners.length !== 1) throw Error('Bot API process is unavailable or ambiguous');
  const ports = [...new Set(rows.filter(row => row.OwningProcess === owners[0]
    && row.LocalPort >= configuredPort && row.LocalPort <= Math.min(configuredPort + 100, 65535)
    && row.LocalPort !== apiPort).map(row => row.LocalPort))];
  if (ports.includes(configuredPort)) return configuredPort;
  if (ports.length !== 1) throw Error('Bot WebUI process is unavailable or ambiguous');
  return ports[0];
}
