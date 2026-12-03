// Read existing local previews only. No new rendering, image repair, QQ or gallery writes.
import fs from 'node:fs/promises';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { verifyClosedMouth } from '../character-art.mjs';
const dir = 'docs/review-20261129/i-04-wave-hanfu';
const cases = [
  { id: 'wave-initial-open', report: 'wave-initial.json', expected: 'open' },
  { id: 'wave-after-open', report: 'wave-after.json', expected: 'open' },
  { id: 'wave-after2-closed', report: 'wave-after2.json', expected: 'closed' },
  { id: 'hanfu-after2-closed', report: 'hanfu-after2.json', expected: 'closed' },
];
const rows = [];
for (const item of cases) {
  const report = JSON.parse(await fs.readFile(`${dir}/${item.report}`, 'utf8'));
  const row = { ...item, file: report.file, checkedAt: new Date().toISOString() };
  try {
    row.audit = await verifyClosedMouth(report.file);
    if (row.audit.crop) await sharp(report.file).extract(row.audit.crop).resize(768, 768, { fit: 'inside', kernel: 'nearest' }).png().toFile(`${dir}/${item.id}-mouth-closeup.png`);
    row.matchesVisualExpectation = row.audit.responseValid && row.audit.mouthState === row.expected;
  } catch (error) { row.error = { code: error.code ?? error.name, message: String(error.message).slice(0, 350) }; }
  rows.push(row);
  await fs.writeFile(`${dir}/mouth-closeup-verification.json`, JSON.stringify({ checkedAt: new Date().toISOString(), realImagesGenerated: 0, qqSends: 0, cases: rows }, null, 2) + '\n');
  console.log(JSON.stringify({ case: item.id, state: row.audit?.mouthState, matched: row.matchesVisualExpectation, error: row.error }));
}
