import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import sharp from '../../dsh-app/node_modules/sharp/dist/index.mjs';
import { selectCommunityReference } from '../character-art.mjs';
import { imageAcceptanceCases } from './image-acceptance-cases.mjs';
const work = import.meta.dirname;
const out = path.resolve(work, '../../../生图测试/20261101/七图结构改进');
fs.mkdirSync(out, { recursive: true });
const old = JSON.parse(fs.readFileSync(path.resolve(out, '../manifest.json'), 'utf8')).results;
const specs = [
  [3, 'reading', 'Preserve the two hands holding the same open book in image 1. Both eyes look down at the pages, a gentle closed-mouth smile. Cozy study with a window and bookshelves.'],
  [10, 'run-happy', 'Running on a sunny beach, wearing sportswear, laughing happily. Show a clear gap between the raised rear shoe and the tail. Both hands are small relaxed running hands.'],
  [12, 'sit-sleepy', 'Preserve the seated knees-up pose in image 1: thighs bend toward the chest, both hands rest on the knees, exactly two feet together on the floor. Sleepy half-lidded eyes. Moonlit study with bookshelves.'],
  [17, 'jealous-accessories', 'Standing on a moonlit beach, wearing black glasses and a scarf, jealous pout. Both arms gently down, both wrists extend out of the sleeves and both open palms are clearly visible away from the skirt.'],
  [22, 'jump-happy', 'Preserve the jumping pose in image 1. Sportswear and a happy laugh. Both knees bent, two visible shoes below the knees, the rear shoe is clearly separated from the tail. Open hands with rounded separated fingers. Forest setting.'],
  [28, 'girl-longdress-frightened', 'Use only the single front-view girl from image 1, in the same long dress. Frightened expression, both hands down with fingers visible. Exactly one whale tail attached behind the waist, sweeping separately to one side. Deep sea bubbles and light rays.'],
  [29, 'girl-exasperated', 'One normal-proportion whale girl in the classic maid outfit, standing beside an office desk, resigned expression. Both arms relaxed down, both hands visible beside the skirt with natural wrists and fingers. Feet side by side with a gap.'],
];
const results = [];
for (const [number, name, direction] of specs) {
  const test = imageAcceptanceCases[name];
  const plan = selectCommunityReference(test.request);
  let reference = plan.variations.find(v=>v.use==='pose')?.file ?? plan.identityAnchors[0];
  let crop = null;
  if (number === 28) {
    reference = plan.variations.find(v=>v.use==='outfit').file;
    crop = { left: 40, top: 0, width: 445, height: 665 };
    const source = reference;
    reference = path.join(out, 'longdress-front-reference.png');
    await sharp(source).extract(crop).png().toFile(reference);
    crop = { source, rect: crop, sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex') };
  }
  const renderPrompt = `Create one standalone 2D anime illustration of the single whale girl in image 1. Preserve her character identity, blue hair gradient and the continuous anatomy of this one body. ${direction} Exactly two arms, two hands, two legs, two feet and one tail. Keep each leg connected to its own foot, and the tail separately connected behind the pelvis. Full-body framing, clear limb silhouettes, simple readable hand shapes.`;
  const config = { name, number, reference, referenceSha256: crypto.createHash('sha256').update(fs.readFileSync(reference)).digest('hex'), crop, renderPrompt };
  const configFile = path.join(out, name+'-config.json');
  fs.writeFileSync(configFile, JSON.stringify(config,null,2));
  const cached = fs.readdirSync(work).filter(n=>n.startsWith('reference-preview-')).flatMap(n=>{
    try { const file=path.join(work,n,'preview-report.json');const report=JSON.parse(fs.readFileSync(file,'utf8'));return report.structureConfig?.renderPrompt===renderPrompt&&report.caseName===name ? [{file,report}] : []; }catch{return[];}
  })[0];
  let match = cached;
  if (!match) {
    console.log(`START ${number} ${name}`);
    const log=fs.openSync(path.join(out,name+'.log'),'w');
    try { await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(work,'reference-combination-preview.mjs'),'--case',name,'--seed',String(old.find(r=>r.name===name).seed),'--gpu-vae','--live-model','--frozen-scene','--structure-config',configFile],{windowsHide:true,stdio:['ignore',log,log]});child.once('error',reject);child.once('close',resolve);}); }finally{fs.closeSync(log);}
    const latest=JSON.parse(fs.readFileSync(path.join(work,'latest-reference-preview.json'),'utf8'));
    if(latest.caseName!==name||!latest.structureConfig)throw Error('Unexpected preview report');
    match={file:path.join(latest.sandbox,'preview-report.json'),report:latest};
  }
  const {report}=match;
  const source=report.images[0];
  if(source){fs.copyFileSync(source,path.join(out,name+'.png'));if(fs.existsSync(source+'.verification.json'))fs.copyFileSync(source+'.verification.json',path.join(out,name+'-verification.json'));}
  fs.copyFileSync(match.file,path.join(out,name+'-report.json'));
  results.push({number,name,title:test.title,original:'../'+name+'.png',image:source?name+'.png':null,automaticApproval:report.automaticApproval,elapsedSeconds:+(report.elapsedMs/1000).toFixed(1),error:report.pipelineError,source,config});
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
  console.log(`DONE ${number} image=${!!source} modelPassed=${report.automaticApproval}`);
}
