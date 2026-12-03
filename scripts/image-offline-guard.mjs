// Preloaded in each test process. Model/service calls must use injected fakes.
globalThis.fetch = () => { throw new Error('Real fetch is blocked during image offline checks'); };
