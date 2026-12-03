// One budget shared by the image service, renderer and chat client.
export const IMAGE_STAGE_TIMEOUT_MS = Object.freeze({
  prompt: 20_000,
  rendering: 420_000,
  checking: 45_000,
  describing: 30_000,
  delivering: 45_000,
  overhead: 40_000,
});
export const IMAGE_GENERATION_TIMEOUT_MS = IMAGE_STAGE_TIMEOUT_MS.rendering;
export const IMAGE_DELIVERY_TIMEOUT_MS = Object.values(IMAGE_STAGE_TIMEOUT_MS).reduce((total, duration) => total + duration, 0);
export const IMAGE_REQUEST_TIMEOUT_MS = IMAGE_DELIVERY_TIMEOUT_MS;
