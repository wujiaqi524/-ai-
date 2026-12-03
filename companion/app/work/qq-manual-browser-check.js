async page => {
  await page.getByRole('button', { name: '复制', exact: true }).first().click();
  const result = await page.evaluate(async () => {
    const samples = await Promise.all([...document.querySelectorAll('audio')].map(audio => new Promise(resolve => {
      audio.onloadedmetadata = () => resolve({ ok: audio.duration > 0, duration: audio.duration });
      audio.onerror = () => resolve({ ok: false });
      audio.preload = 'metadata'; audio.load();
      setTimeout(() => resolve({ ok: false, timeout: true }), 5000);
    })));
    return { buttons: document.querySelectorAll('#commands button').length,
      copied: [...document.querySelectorAll('button')].some(button => button.textContent === '已复制'),
      samples, horizontalOverflow: document.documentElement.scrollWidth > innerWidth };
  });
  return result;
}
