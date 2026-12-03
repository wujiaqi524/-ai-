// Read-only preflight inventory. Ready does not mean a real picture passed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';
import { imageCoverageCases } from './image-coverage-cases.mjs';
import { selectCommunityReference, isCharacterArt } from '../character-art.mjs';

const root = import.meta.dirname;
const manifestFile = path.join(root, '../image-engine/references/90_管理/community/community-assets.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile));
const report = {
  createdAt: new Date().toISOString(), phase: 'inventory-only; not real rendering or acceptance',
  sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(manifestFile)).digest('hex'),
  disabledForms: manifest.disabledForms ?? [],
  styles: manifest.renderStyles.options.map(({ id, label }) => ({ id, label })),
  materialCategories: [...new Set(manifest.assets.map(item => item.category))].sort(),
  cases: [],
};
for (const [id, item] of Object.entries(imageAcceptanceCases)) {
  if (item.developmentOnly) continue;
  const naturalCharacterRoute = isCharacterArt(item.request);
  const character = item.character ?? naturalCharacterRoute;
  const result = { id, title: item.title, request: item.request, character,
    routeOverrideDiffersFromAutomatic: character !== naturalCharacterRoute,
    coverage: item.coverage ?? [], realPictureReviewed: false, acceptance: 'pending' };
  try {
    const plan = character ? selectCommunityReference(item.request) : null;
    result.preflight = plan?.missingFacets.length ? 'missing-materials' : 'ready-for-render';
    result.missingFacets = plan?.missingFacets ?? [];
    result.style = plan?.style.id ?? null;
  } catch (error) { result.preflight = 'rejected'; result.reason = error.message; }
  report.cases.push(result);
}
report.summary = Object.fromEntries(['ready-for-render', 'missing-materials', 'rejected'].map(state => [state, report.cases.filter(item => item.preflight === state).length]));
report.additionalCoverageCases = Object.entries(imageCoverageCases).map(([id, item]) => {
  const plan = item.character ? selectCommunityReference(item.request) : null;
  return { id, title: item.title, request: item.request, seed: item.seed, coverage: item.coverage,
    routeMatchesAutomatic: isCharacterArt(item.request) === item.character,
    preflight: plan?.missingFacets.length ? 'missing-materials' : 'ready-for-render',
    missingFacets: plan?.missingFacets ?? [], style: plan?.style.id ?? null, acceptance: 'pending; see batch evidence' };
});
fs.writeFileSync(path.join(root, 'image-test-matrix.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ styles: report.styles, categories: report.materialCategories, cases: report.cases.length, summary: report.summary,
  readyCases: report.cases.filter(item => item.preflight === 'ready-for-render').map(item => item.id) }, null, 2));
