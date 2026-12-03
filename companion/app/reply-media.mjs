// Parse internal image choices, never expose their payload as chat text.
export function extractReplyMedia(value, { allowMedia = true, allowDraw = true, allowPortrait = true } = {}) {
  let drawPrompt = '', portraitChosen = false;
  const text = String(value ?? '').replace(/\[\[(draw|portrait)\b([\s\S]*?)(?:\]\]|$)/giu, (whole, kind, payload) => {
    const closed = whole.endsWith(']]');
    if (allowMedia && closed) {
      if (kind.toLowerCase() === 'portrait' && allowPortrait && !payload.trim()) portraitChosen = true;
      if (kind.toLowerCase() === 'draw' && allowDraw && !drawPrompt) {
        const match = /^\s*[:：]\s*([^\[\]]{1,1000})\s*$/u.exec(payload);
        if (match) drawPrompt = match[1].trim();
      }
    }
    return '';
  }).trim();
  return { text, drawPrompt, portraitChosen: portraitChosen && !drawPrompt };
}
