async (page) => {
  const retained = await page.getByText('当前音色：可爱活泼', { exact: true }).isVisible();
  const grid = page.getByLabel('可爱轻甜试听').locator('..').locator('..');
  const overflow = await grid.evaluate(el => ({ width: el.getBoundingClientRect().width, scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth, cards: el.children.length }));
  await grid.screenshot({ path: 'output/playwright/voice-library-mobile.png' });
  const select = async label => {
    const responsePromise = page.waitForResponse(response => response.url().endsWith('/self/api/voice-library-select'));
    await page.getByLabel(label + '试听').locator('..').getByRole('button', { name: '设为当前', exact: true }).click();
    const response = await responsePromise;
    const data = await response.json();
    if (!data.ok) throw Error('Voice switch did not succeed');
    return data.value.library.currentId;
  };
  const original = await select('原 A · 温柔成熟');
  const cute = await select('可爱轻甜');
  const current = await page.request.post('http://127.0.0.1:3081/self/api/voice-library-list', { data: {} });
  const body = await current.json();
  return { refreshRetainedBright: retained, originalSelected: original === 'sweet-20261101-120902-1b99',
    cuteSelected: cute === 'cute-soft-20261130', finalCurrentId: body.value.currentId,
    voiceCount: body.value.voices.length, mobileGrid: overflow, realQQMessagesSent: 0 };
}
