// Understand a fixed 20-image pilot across categories. Never send QQ messages.
import { runGalleryPilot } from '../gallery-index.mjs';
if (process.argv.length > 2) throw Error('This entry processes the fixed 20-image pilot only.');
const { summary } = await runGalleryPilot();
console.log(JSON.stringify(summary));
console.log('DONE: gallery pilot saved; no QQ sends or original asset edits');
