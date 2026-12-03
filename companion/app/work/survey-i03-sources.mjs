// Public upstream metadata only; no credentials, installs or media generation.
import fs from 'node:fs/promises';
const directory = 'docs/review-20261129/i-03/source-survey';
await fs.mkdir(directory, { recursive: true });
const repositories = ['AATINF/deepseek-whale-girl-assets', 'xiaoweigen/deepseek-dafeiyu-assets', 'Henryang777/whale-girl-plus'];
const reports = await Promise.all(repositories.map(async repository => {
  const url = `https://api.github.com/repos/${repository}/git/trees/main?recursive=1`;
  try {
    const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nimu-reference-review' },
      redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.tree) || data.truncated) throw Error('Incomplete source tree');
    const images = data.tree.filter(item => item.type === 'blob' && /\.(?:png|jpg|jpeg|webp)$/iu.test(item.path));
    const relevant = images.filter(item => /reading|read[-_ ]|book|idle|stand|normal|default|pose|neutral|base|chibi|look|arms|垂|站|书|姿势/iu.test(item.path));
    const report = { checkedAt: new Date().toISOString(), repository, url, rootSha: data.sha,
      imageFiles: images.length, relevant: relevant.map(({ path, sha, size }) => ({ path, gitBlobSha: sha, bytes: size })),
      policyDocuments: data.tree.filter(item => item.type === 'blob' && /(?:^|\/)(?:readme|notice|license)[^/]*$/iu.test(item.path)).map(item => item.path) };
    await fs.writeFile(`${directory}/${repository.split('/')[0]}.json`, JSON.stringify({ ...report, allImages: images.map(({ path, sha, size }) => ({ path, gitBlobSha: sha, bytes: size })) }, null, 2) + '\n');
    return report;
  } catch (error) {
    const report = { checkedAt: new Date().toISOString(), repository, url, error: error.message };
    await fs.writeFile(`${directory}/${repository.split('/')[0]}.json`, JSON.stringify(report, null, 2) + '\n');
    return report;
  }
}));
console.log(JSON.stringify(reports, null, 2));
