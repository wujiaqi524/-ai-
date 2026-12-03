// Experimental pixel utilities; no model calls or production writes.
function validate(width, height, rect) {
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0) || width * height > 40_000_000)
    throw Error('Invalid image dimensions');
  if (!rect || !['left', 'top', 'width', 'height'].every(key => Number.isSafeInteger(rect[key])) ||
    rect.left < 0 || rect.top < 0 || rect.width <= 0 || rect.height <= 0 ||
    rect.left + rect.width > width || rect.top + rect.height > height) throw Error('Edit rectangle outside image');
}
function validatePixels(original, edited, width, height, channels, rect) {
  validate(width, height, rect);
  if (![3, 4].includes(channels) || original.length !== width * height * channels || edited.length !== original.length)
    throw Error('Image pixel sizes do not match');
}
export function localEditMask(width, height, rect) {
  validate(width, height, rect);
  const mask = Buffer.alloc(width * height);
  for (let y = rect.top; y < rect.top + rect.height; y++) mask.fill(255, y * width + rect.left, y * width + rect.left + rect.width);
  return mask;
}
export function blendLocalEdit(original, edited, { width, height, channels, rect, feather = 3 }) {
  validatePixels(original, edited, width, height, channels, rect);
  if (!Number.isSafeInteger(feather) || feather < 0 || feather * 2 >= Math.min(rect.width, rect.height)) throw Error('Invalid feather size');
  const result = Buffer.from(original);
  for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) {
    const distance = Math.min(x, y, rect.width - x - 1, rect.height - y - 1);
    const weight = feather ? Math.min(1, distance / feather) : 1;
    const offset = ((rect.top + y) * width + rect.left + x) * channels;
    for (let c = 0; c < channels; c++) result[offset + c] = Math.round(original[offset + c] * (1 - weight) + edited[offset + c] * weight);
  }
  return result;
}
export function localEditDifference(original, edited, { width, height, channels, rect }) {
  validatePixels(original, edited, width, height, channels, rect);
  let insideChangedPixels = 0, outsideChangedPixels = 0, maxOutsideChannelDelta = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height;
    const offset = (y * width + x) * channels;
    let difference = 0;
    for (let c = 0; c < channels; c++) difference = Math.max(difference, Math.abs(original[offset + c] - edited[offset + c]));
    if (difference) {
      if (inside) insideChangedPixels++;
      else { outsideChangedPixels++; maxOutsideChannelDelta = Math.max(maxOutsideChannelDelta, difference); }
    }
  }
  return { insideChangedPixels, outsideChangedPixels, maxOutsideChannelDelta };
}
