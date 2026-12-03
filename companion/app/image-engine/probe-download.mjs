import fs from 'node:fs/promises';
const start = Date.now();
try {
  const r = await fetch('https://huggingface.co/Lykon/DreamShaper/resolve/228d79cb20811466f5c5710aa91f05dabd0b8a14/DreamShaper8_LCM.safetensors', { headers: { range: 'bytes=105242880-109437183' }, signal: AbortSignal.timeout(20000) });
  if (r.status !== 206) throw Error('Expected range, got ' + r.status);
  const data = Buffer.from(await r.arrayBuffer());
  await fs.writeFile(new URL('./node-probe.part', import.meta.url), data);
  console.log(JSON.stringify({ bytes: data.length, ms: Date.now() - start }));
} catch (e) { console.log(e.message); process.exitCode = 1; }
