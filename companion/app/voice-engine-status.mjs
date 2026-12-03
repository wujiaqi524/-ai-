import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./voice-engine/breeze/', import.meta.url));
export function readVoiceEngineFiles(directory = root) {
  try {
    const sources = JSON.parse(fs.readFileSync(path.join(directory, 'sources.json'), 'utf8'));
    const runtime = path.join(directory, 'runtime', sources.runtime.version);
    const manifest = JSON.parse(fs.readFileSync(path.join(runtime, 'install-manifest.json'), 'utf8'));
    if (manifest.archiveSha256 !== sources.runtime.sha256) throw Error('runtime-files-unverified');
    for (const [name, hash] of Object.entries(manifest.files ?? {})) {
      const file = path.resolve(runtime, name), rel = path.relative(runtime, file);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !/^[a-f0-9]{64}$/iu.test(hash) || !fs.statSync(file).isFile()) throw Error('runtime-files-missing');
    }
    if (!manifest.cli || !Object.hasOwn(manifest.files, manifest.cli)) throw Error('runtime-files-missing');
    const model = path.join(directory, 'models', sources.model.file);
    if (!fs.statSync(model).isFile() || fs.statSync(model).size !== sources.model.size) return { ready: false, reason: 'model-files-missing', verification: 'presence-and-model-size' };
    return { ready: true, reason: 'files-present-not-inference-probed', verification: 'presence-and-model-size' };
  } catch { return { ready: false, reason: 'runtime-files-missing-or-unreadable', verification: 'presence-and-model-size' }; }
}
