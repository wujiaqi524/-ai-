import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { selectCommunityReference } from '../character-art.mjs';
const work = import.meta.dirname;
const out = path.resolve(work, '../../../生图测试/20261101/配色服饰改进');
fs.mkdirSync(out, { recursive: true });
const reference = selectCommunityReference('Q版').identityAnchors[0];
const specs = [
  [3, 'reading', 20261103, 'Sitting in a cozy study, both hands holding ONE open book, looking down at its pages with a gentle closed mouth smile. Both feet on the floor. No waving hand.'],
  [10, 'run-happy', 20261110, 'Running along a sunny beach, wearing a navy and white athletic shirt and navy sports shorts, white ankle socks and navy running shoes. Happy expression. One foot planted and the other raised, a clear gap between the rear shoe and the tail.'],
  [17, 'jealous-accessories', 20261117, 'Standing on a moonlit beach wearing black glasses and a navy scarf over the original maid outfit. Jealous pout. Both arms relaxed beside her, two hands visible beyond the cuffs. Preserve WHITE FRILLED ANKLE SOCKS on BOTH ankles and NAVY MARY JANE SHOES, each with an instep strap and a SMALL GOLD BOW on its outer side, exactly as in image 1.'],
  [22, 'jump-happy', 20261140, 'Jumping in a forest, happy expression, wearing a navy and white athletic shirt and navy sports shorts, white ankle socks and navy running shoes. Both knees bent and exactly two shoes visible, separated from the tail. Two small relaxed hands, no added wave.'],
];
const results = [];
for (const [number, name, seed, direction] of specs) {
  const renderPrompt = `One single chibi whale girl, 2.5-head-tall, matching image 1. Copy the reference hair colors precisely: dark indigo crown and bangs, rich medium BLUE main hair, a little muted light BLUE only at the lowest curled tips. Main hair must stay blue, never turquoise, cyan, teal, gray or purple. Cornflower blue eyes, navy fin ears and one dark navy whale tail. ${number === 3 || number === 17 ? 'Copy the navy and warm-white maid clothing, gold trim and whale apron from image 1.' : ''} ${direction} Exactly two arms, two naturally connected hands, two legs and two feet. One tail connects behind the pelvis and curves sideways behind the legs with clear separation. Full-body 2D anime illustration, clear anatomy, restrained environmental lighting that preserves the local blue colors.`;
  const configFile = path.join(out, name + '-config.json');
  fs.writeFileSync(configFile, JSON.stringify({ number, name, reference, renderPrompt }, null, 2));
  const log = fs.openSync(path.join(out, name + '.log'), 'w');
  console.log(`START ${number} ${name}`);
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(work, 'reference-combination-preview.mjs'), '--case', name, '--seed', String(seed), '--gpu-vae', '--live-model', '--frozen-scene', '--structure-config', configFile], { windowsHide: true, stdio: ['ignore', log, log] });
      child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(Error(`Preview exited ${code}; see ${name}.log`)));
    });
  } finally { fs.closeSync(log); }
  const report = JSON.parse(fs.readFileSync(path.join(work, 'latest-reference-preview.json'), 'utf8'));
  if (report.caseName !== name || report.structureConfig?.renderPrompt !== renderPrompt) throw Error('Unexpected report');
  const source = report.images[0];
  if (source) {
    fs.copyFileSync(source, path.join(out, name + '.png'));
    if (fs.existsSync(source + '.verification.json')) fs.copyFileSync(source + '.verification.json', path.join(out, name + '-verification.json'));
  }
  fs.writeFileSync(path.join(out, name + '-report.json'), JSON.stringify(report, null, 2));
  results.push({ number, name, image: source ? name + '.png' : null, automaticApproval: report.automaticApproval, error: report.pipelineError, elapsedSeconds: +(report.elapsedMs / 1000).toFixed(1) });
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`DONE ${number} image=${!!source} modelPassed=${report.automaticApproval}`);
}
