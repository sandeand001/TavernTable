import { createPhysicalAreaContext } from './physicalAreaContext.js';

let context = null;
let contextKey = null;

globalThis.onmessage = ({ data }) => {
  try {
    if (contextKey !== data.contextKey) {
      context = createPhysicalAreaContext(data.snapshot);
      contextKey = data.contextKey;
    }
    if (!context) throw new Error('The physical movement outline has no geometry context');
    const builder = context.outline(data.query);
    let result;
    let publishedAt = performance.now();
    do {
      result = builder.next();
      if (!result.done && result.value && performance.now() - publishedAt >= 16) {
        globalThis.postMessage({
          id: data.id,
          contextKey,
          positions: result.value,
          complete: false,
        });
        publishedAt = performance.now();
      }
    } while (!result.done);
    globalThis.postMessage({
      id: data.id,
      contextKey,
      positions: result.value,
      complete: true,
    });
  } catch (error) {
    globalThis.postMessage({
      id: data.id,
      contextKey: data.contextKey,
      error: error instanceof Error ? error.message : String(error),
      complete: true,
    });
  }
};
