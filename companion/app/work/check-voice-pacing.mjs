// Synthetic audit only: source WAV and the actual QQ codec round trip. No QQ sends.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAsrClient } from '../asr-client.mjs';
import { encodeVoiceSample } from '../reply-voice.mjs';
import { normalizeQqAudio } from '../qq-audio.mjs';
import { compareSpeechText, VOICE_CONTENT_VERSION } from '../voice-content-check.mjs';

export async function auditVoicePacing(directory) {
  const root = await fs.realpath(directory), reportFile = path.join(root, 'analysis.json');
  const generation = JSON.parse(await fs.readFile(path.join(root, 'generation.json'), 'utf8'));
  if (generation.kind !== 'synthetic-local-five-voice-comparison' || generation.complete !== true
      || generation.sendsMessages !== false || generation.productionSettingsChanged !== false
      || !Array.isArray(generation.rows) || generation.rows.length < 1 || generation.rows.length > 10)
    throw Error('Expected a complete synthetic generation report');
  const output = await fs.open(reportFile, 'wx');
  const asr = createAsrClient();
  const report = { kind: 'synthetic-local-source-and-codec-comparison', version: VOICE_CONTENT_VERSION,
    qqSends: 0, settingsChanged: false, subjectiveAccepted: false, complete: false, rows: [] };
  const save = () => fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
  await output.close();
  try {
    for (const row of generation.rows) {
      const record = { voiceId: row.savedVoice?.id, voiceLabel: row.voiceLabel, caseId: row.caseId,
        text: row.text, durationSeconds: row.durationSeconds, pace: row.textCharsPerAudioSecond, pauses: row.pauseEstimates };
      try {
        const audio = await fs.realpath(row.audio), relative = path.relative(root, audio);
        if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || path.extname(audio) !== '.wav') throw Error('Audio outside synthetic audit');
        const source = await asr.transcribe(audio, { timeoutMs: 30000 });
        const encoded = await encodeVoiceSample(await fs.readFile(audio));
        const decoded = await normalizeQqAudio(encoded.silk);
        const decodedFile = audio.replace(/\.wav$/u, '.decoded.wav');
        await fs.writeFile(audio.replace(/\.wav$/u, '.silk'), encoded.silk, { flag: 'wx' });
        await fs.writeFile(decodedFile, decoded.bytes, { flag: 'wx' });
        const played = await asr.transcribe(decodedFile, { timeoutMs: 15000 });
        Object.assign(record, { source: { text: source.text, check: compareSpeechText(row.text, source) },
          decoded: { text: played.text, check: compareSpeechText(row.text, played) },
          codec: { sourceMs: encoded.sourceDurationMs, frameMs: encoded.durationMs,
            roundTripFormat: decoded.format, sameTranscript: source.text === played.text } });
      } catch {
        record.error = 'local-audit-case-unconfirmed';
      }
      report.rows.push(record); await save();
      console.log(JSON.stringify({ voice: record.voiceId, case: record.caseId, source: record.source?.check.state,
        decoded: record.decoded?.check.state, error: record.error }));
    }
    report.complete = true; await save();
    return report;
  } finally { await asr.close(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw Error('Usage: check-voice-pacing.mjs <synthetic-audit-directory>');
  const report = await auditVoicePacing(process.argv[2]);
  if (report.rows.some(row => row.error)) process.exitCode = 1;
}
