import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
const directory = 'docs/review-20261129/i-03/source-survey';
const sha1 = value => createHash('sha1').update(value).digest('hex');
async function publicFetch(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'Nimu-reference-review' }, redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw Error(`HTTP ${response.status}: ${url}`);
      return response;
    } catch (error) {
      if (!['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(error.cause?.code) || attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
}
const jobs = [
  { repository: 'AATINF/deepseek-whale-girl-assets', files: ['README.md'] },
  { repository: 'Henryang777/whale-girl-plus', files: ['NOTICE.md', 'README.md'] },
];
for (const job of jobs) {
  const ref = await (await publicFetch(`https://api.github.com/repos/${job.repository}/git/ref/heads/main`)).json();
  const commit = ref.object.sha;
  const documents = await Promise.all(job.files.map(async file => {
    const url = `https://raw.githubusercontent.com/${job.repository}/${commit}/${file}`;
    const response = await publicFetch(url);
    const bytes = Buffer.from(await response.arrayBuffer());
    const text = bytes.toString('utf8');
    if (!bytes.length || /<!doctype html|<html/iu.test(text.slice(0, 100))) throw Error('Invalid source document');
    const destination = `${directory}/${job.repository.split('/')[0]}-${file}`;
    try { await fs.writeFile(destination, bytes, { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST' || !bytes.equals(await fs.readFile(destination))) throw error; }
    return { file, url, savedAs: destination, gitBlobSha: sha1(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])),
      sha256: createHash('sha256').update(bytes).digest('hex'), relevantLines: text.split(/\r?\n/u).filter(line => /[Cc]0[0-9]|[Cc][1-9][0-9]|垂|站姿|阅读|看书|少女|Q版|非商业|许可|[Ll]icense|[Rr]eading|版权|增强|[Cc]opyright|[Nn]on-commercial/u.test(line)).slice(0, 80) };
  }));
  await fs.writeFile(`${directory}/${job.repository.split('/')[0]}-policy-check.json`, JSON.stringify({ checkedAt: new Date().toISOString(), repository: job.repository, commit, documents }, null, 2) + '\n');
  console.log(JSON.stringify({ repository: job.repository, commit, documents: documents.map(({ file, savedAs, sha256 }) => ({ file, savedAs, sha256 })) }, null, 2));
}
