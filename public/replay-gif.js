'use strict';

(() => {
  const workerUrl = new URL('replay-gif-worker.js', document.currentScript.src);
  const minimumFrameTime = 80;
  const maxFrames = 48;

  function fitAxis(start, end, limit, minimum) {
    const first = Math.max(0, Math.floor(start));
    const last = Math.min(limit, Math.ceil(end));
    const size = Math.max(minimum, last - first);
    return [Math.max(0, Math.min(limit - size, Math.round((first + last - size) / 2))), size];
  }

  async function createGif(timeline, elapsed, playbackRate, sprites, art, palettes, stages, chapterAt) {
    const capture = timeline.exportWindow(elapsed, chapterAt);
    const frameTime = Math.max(minimumFrameTime, Math.ceil((capture.end - capture.start) / (playbackRate * maxFrames * 10)) * 10);
    const scene = document.createElement('canvas');
    scene.width = 420;
    scene.height = 270;
    const renderer = new ArenaRenderer(scene, sprites, art, palettes, { stages });
    const bounds = capture.bounds ?? { left: 0, top: 0, right: scene.width, bottom: scene.height };
    const [left, sourceWidth] = fitAxis(bounds.left, bounds.right, scene.width, 180);
    const [top, sourceHeight] = fitAxis(bounds.top, bounds.bottom, scene.height, 120);
    const scale = Math.min(1, 300 / sourceWidth, 200 / sourceHeight);
    const width = Math.round(sourceWidth * scale), height = Math.round(sourceHeight * scale);
    const crop = document.createElement('canvas');
    crop.width = width;
    crop.height = height;
    const context = crop.getContext('2d', { alpha: false, willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    const frames = [];
    for (let offset = capture.start; offset < capture.end; offset += frameTime * playbackRate) {
      const { world, celebration } = timeline.frameAt(offset);
      const winner = world.result ? world.players.find(player => player.id === world.winner) : null;
      renderer.draw(world, winner, celebration);
      context.drawImage(scene, left, top, sourceWidth, sourceHeight, 0, 0, width, height);
      frames.push(context.getImageData(0, 0, width, height).data.buffer);
      if (frames.length % 5 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (!frames.length) throw new Error('No GIF frames available');

    return new Promise((resolve, reject) => {
      const worker = new Worker(workerUrl, { type: 'module' });
      worker.onmessage = ({ data }) => {
        worker.terminate();
        if (data.error) reject(new Error(data.error));
        else resolve(new Blob([data.bytes], { type: 'image/gif' }));
      };
      worker.onerror = () => {
        worker.terminate();
        reject(new Error('GIF encoder could not load'));
      };
      worker.postMessage({ frames, width, height, delay: frameTime }, frames);
    });
  }

  window.ReplayGif = { create: createGif };
})();
