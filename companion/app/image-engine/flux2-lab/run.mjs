import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const ROOT='E:/NimuQDock-dsh/companion/app/image-engine/flux2-lab';
const stage=(name,detail)=>fs.writeFileSync(path.join(ROOT,'status.json'),JSON.stringify({stage:name,detail,productionActivated:false,updatedAt:new Date().toISOString()},null,2));
function run(file){return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,['--use-system-ca',path.join(ROOT,file)],{cwd:ROOT,windowsHide:true,stdio:'inherit',env:{...process.env,TEMP:path.join(ROOT,'work'),TMP:path.join(ROOT,'work')}});
  child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(file+' exited '+code)));
});}
try {
  stage('downloading','Pinned quantized reference-editing models; original image/voice services unchanged');
  await run('download.mjs');
  stage('previewing','Local reference-editing previews only, no QQ or Qzone sends');
  await run('preview.mjs');
} catch(error) {
  stage('failed',String(error.message).slice(0,250));
  console.error('Experiment failed; preserve models/chunks and inspect local logs.');
  process.exitCode=1;
}
