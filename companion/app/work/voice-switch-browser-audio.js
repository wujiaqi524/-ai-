async (page) => {
  const audio = page.getByLabel('可爱轻甜试听');
  await audio.evaluate(el => el.load());
  await page.waitForFunction(() => {
    const el = document.querySelector('audio[aria-label="可爱轻甜试听"]');
    return el && el.readyState >= 2 && Number.isFinite(el.duration);
  });
  const result = await audio.evaluate(async el => {
    await el.play();
    const playing = !el.paused;
    el.pause();
    return { duration: el.duration, readyState: el.readyState, decoded: !el.error, playbackStarted: playing };
  });
  return result;
}
