'use strict';

(() => {
  const workerUrl = new URL('replay-gif-worker.js', document.currentScript.src);
  const width = 180, height = 120;
  const frameTime = 80;

  async function createGif(timeline, elapsed, playbackRate, sprites, art, palettes, stages) {
    const capture = timeline.exportWindow(elapsed);
    const scene = document.createElement('canvas');
    scene.width = 420;
    scene.height = 270;
    const renderer = new ArenaRenderer(scene, sprites, art, palettes, { stages });
    const crop = document.createElement('canvas');
    crop.width = width;
    crop.height = height;
    const context = crop.getContext('2d', { alpha: false, willReadFrequently: true });
    context.imageSmoothingEnabled = false;
    const left = Math.max(0, Math.min(scene.width - width, Math.round(capture.x - width / 2)));
    const top = Math.max(0, Math.min(scene.height - height, Math.round(capture.y - height / 2 + 3)));
    const frames = [];
    for (let offset = capture.start; offset < capture.end; offset += frameTime * playbackRate) {
      const { world, celebration } = timeline.frameAt(offset);
      const winner = world.result ? world.players.find(player => player.id === world.winner) : null;
      renderer.draw(world, winner, celebration);
      context.drawImage(scene, left, top, width, height, 0, 0, width, height);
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
