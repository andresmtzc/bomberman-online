import { GIFEncoder, applyPalette, quantize } from './vendor/gifenc.js';

self.onmessage = ({ data: { frames, width, height, delay } }) => {
  try {
    const pixels = frames.map(frame => new Uint8Array(frame));
    const sampleEvery = 12;
    const sample = new Uint8Array(Math.ceil(width * height / sampleEvery) * pixels.length * 4);
    let offset = 0;
    for (const [i, frame] of pixels.entries()) {
      for (let pixel = i % sampleEvery; pixel < width * height; pixel += sampleEvery) {
        const at = pixel * 4;
        sample[offset++] = frame[at];
        sample[offset++] = frame[at + 1];
        sample[offset++] = frame[at + 2];
        sample[offset++] = 255;
      }
    }
    const palette = quantize(sample.subarray(0, offset), 96);
    const transparentIndex = palette.length;
    const gif = GIFEncoder();
    let previous;
    for (const frame of pixels) {
      const indexed = applyPalette(frame, palette);
      if (previous) {
        const changes = indexed.slice();
        for (let i = 0; i < changes.length; i++) if (indexed[i] === previous[i]) changes[i] = transparentIndex;
        gif.writeFrame(changes, width, height, { delay, dispose: 1, transparent: true, transparentIndex });
      } else {
        gif.writeFrame(indexed, width, height, { palette: [...palette, [0, 0, 0]], delay, repeat: 0, dispose: 1 });
      }
      previous = indexed;
    }
    gif.finish();
    const bytes = gif.bytes();
    self.postMessage({ bytes }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
