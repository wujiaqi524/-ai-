import { localEditMask } from './image-local-pixels.mjs';

// Experimental locator for a horizontally open, red/pink anime mouth only.
// Multiple plausible components or no component must remain unresolved.
export function findOpenMouthRegion(data, { width, height, channels, faceRect, cropRect }) {
  localEditMask(width, height, faceRect); localEditMask(width, height, cropRect);
  if (![3, 4].includes(channels) || data.length !== width * height * channels) throw Error('Image pixel sizes do not match');
  const left = cropRect.left, right = cropRect.left + cropRect.width;
  const top = Math.max(cropRect.top, Math.ceil(faceRect.top + faceRect.height * 0.45));
  const bottom = Math.min(cropRect.top + cropRect.height, faceRect.top + faceRect.height);
  const seen = new Uint8Array(width * height), candidates = [];
  const pink = index => {
    const offset = index * channels, r = data[offset], g = data[offset + 1], b = data[offset + 2];
    return (channels !== 4 || data[offset + 3] >= 128) && r > 120 && r > g * 1.35 && r > b * 1.12;
  };
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const start = y * width + x;
    if (seen[start] || !pink(start)) continue;
    const queue = [start]; seen[start] = 1;
    let minX = x, maxX = x, minY = y, maxY = y;
    for (let i = 0; i < queue.length; i++) {
      const index = queue[i], cx = index % width, cy = Math.floor(index / width);
      minX = Math.min(minX, cx); maxX = Math.max(maxX, cx); minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy, next = ny * width + nx;
        if (nx < left || nx >= right || ny < top || ny >= bottom || seen[next] || !pink(next)) continue;
        seen[next] = 1; queue.push(next);
      }
    }
    const w = maxX - minX + 1, h = maxY - minY + 1, aspect = w / h;
    if (aspect < 2.5 || aspect > 6 || w < faceRect.width * 0.1 || w > faceRect.width * 0.48 ||
      h < Math.max(2, faceRect.height * 0.025) || h > faceRect.height * 0.22 || queue.length < w * h * 0.15 ||
      minX < faceRect.left || maxX >= faceRect.left + faceRect.width) continue;
    candidates.push({ left: minX, top: minY, width: w, height: h });
  }
  if (candidates.length !== 1) throw Object.assign(Error('No unique red/pink open-mouth component'), { code: 'mouth_region_uncertain', candidates });
  const component = candidates[0], margin = Math.max(6, Math.ceil(faceRect.width * 0.05));
  const x = Math.max(faceRect.left, component.left - margin), y = Math.max(top, component.top - margin);
  const rect = { left: x, top: y, width: Math.min(faceRect.left + faceRect.width, component.left + component.width + margin) - x,
    height: Math.min(bottom, component.top + component.height + margin) - y };
  localEditMask(width, height, rect);
  return rect;
}
