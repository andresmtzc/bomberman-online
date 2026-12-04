// Four shades per outfit keep the lighting in the original pixel art.
window.PlayerPalette = (() => {
  const ramps = {
    black:  [0x171a24, 0x252b37, 0x394351, 0x596677],
    green:  [0x145032, 0x208a45, 0x40bb5e, 0x81e48b],
    blue:   [0x233d80, 0x2a5dc3, 0x468bec, 0x85bafa],
    yellow: [0x886122, 0xc6982b, 0xf1c23f, 0xffe978],
    red:    [0x792933, 0xb93240, 0xe74c53, 0xff8781],
    purple: [0x513077, 0x7945ad, 0xa766d5, 0xd79cf1],
    orange: [0x873d21, 0xc36025, 0xed852f, 0xffb367],
  };
  // The original blue suit has its own shades for the torso, seams and shine.
  const blueSuitShades = new Map([
    [0x08193e, 82], [0x033b80, 115], [0x0f499b, 140], [0x0654b1, 165],
    [0x0d78ff, 198], [0x47b2ff, 228], [0x40c1ff, 235], [0xadddff, 249],
  ]);
  const visorEdgeShades = new Set([0xc9683a, 0xfe935e]);
  const visorTints = {
    red: new Map([[0xc9683a, 0x963e37], [0xfe935e, 0xc46953]]),
    orange: new Map([[0xc9683a, 0x9c4d29], [0xfe935e, 0xc76839]]),
  };
  // Sequence 25 in the supplied bomb_bomberman frame table. Ground poses keep
  // the original anchors. The airborne pose moves along one continuous arc.
  const victory = [
    // source x, y, width, height, stage x, stage y, duration (ticks)
    [261, 27, 19, 25, 6, 35, 5],
    [281, 25, 19, 27, 6, 33, 4],
    [301, 22, 20, 31, 8, 29, 3],
    [321, 23, 19, 32, 8, 3, 6],
    [301, 22, 20, 31, 9, 23, 3],
    [341, 23, 20, 30, 7, 30, 3],
    [362, 24, 20, 28, 7, 32, 3],
    [383, 25, 18, 27, 7, 33, 3],
    [402, 28, 19, 24, 6, 36, 5],
    [421, 25, 19, 27, 6, 33, 2],
    [441, 26, 22, 26, 4, 34, 3],
    [463, 26, 20, 26, 6, 34, 3],
  ].map(([sx, sy, w, h, x, y, ticks]) => ({sx, sy, w, h, dx: x - 16, dy: y - 60, ticks}));
  const victoryTicks = victory.reduce((sum, frame) => sum + frame.ticks, 0);
  const jumpStart = victory[0].ticks + victory[1].ticks;
  const jumpTicks = victory[2].ticks + victory[3].ticks + victory[4].ticks;
  function victoryFrame(elapsedSeconds, spaceAboveFeet = Infinity) {
    const loopTick = (Math.max(0, elapsedSeconds) * 30) % victoryTicks;
    let tick = loopTick;
    for (const frame of victory) {
      if (tick < frame.ticks) {
        const jump = (loopTick - jumpStart) / jumpTicks;
        if (jump < 0 || jump >= 1) return frame;
        // Reduce the entire jump near the top edge so the apex never has to
        // be pinned in place by a coordinate clamp.
        const height = Math.max(0, Math.min(25, spaceAboveFeet - victory[3].h));
        return { ...frame, dy: -frame.h - 4 * height * jump * (1 - jump) };
      }
      tick -= frame.ticks;
    }
    return victory[0];
  }

  function collectTint(image, x, y, width, height, outfit, visorEdges) {
    const stride = width + 2;
    const mask = new Uint8Array(stride * (height + 2));
    const pixels = [];
    const rowBytes = image.width * 4;
    const colorAt = i => (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const i = ((y + row) * image.width + x + col) * 4;
        const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2];
        const low = Math.min(r, g, b);
        const neutral = low >= 75 && Math.max(r, g, b) - low <= 25;
        if (!image.data[i + 3]) continue;
        const suitShade = outfit ? blueSuitShades.get(colorAt(i)) : undefined;
        if (suitShade !== undefined) {
          pixels.push([i, suitShade]);
        } else if (neutral) {
          mask[(row + 1) * stride + col + 1] = 1;
        }
      }
    }
    const neighbors = [-stride, -1, 1, stride];
    for (let start = stride; start < mask.length - stride; start++) {
      if (!mask[start]) continue;
      const group = [start];
      mask[start] = 0;
      for (let next = 0; next < group.length; next++) {
        for (const delta of neighbors) {
          const pos = group[next] + delta;
          if (!mask[pos]) continue;
          mask[pos] = 0;
          group.push(pos);
        }
      }
      // The helmet is the large continuous patch. Sleeves, legs and
      // highlights separated from it by the outline retain the original art.
      if (group.length < 35) continue;
      for (const pos of group) {
        const row = Math.floor(pos / stride) - 1;
        const col = pos % stride - 1;
        const i = ((y + row) * image.width + x + col) * 4;
        const shade = Math.round((image.data[i] + image.data[i + 1] + image.data[i + 2]) / 3);
        pixels.push([i, shade]);
        if (outfit) {
          for (const neighbor of [i - rowBytes, i + rowBytes]) {
            const color = colorAt(neighbor);
            if (visorEdgeShades.has(color)) visorEdges.set(neighbor, color);
          }
        }
      }
    }
    return pixels;
  }

  function shadeTable(ramp) {
    const levels = [82, 165, 218, 255];
    const table = new Uint8Array(256 * 3);
    for (let light = 0; light <= 255; light++) {
      const stop = light < levels[1] ? 0 : light < levels[2] ? 1 : 2;
      const fraction = Math.max(0, (light - levels[stop]) / (levels[stop + 1] - levels[stop]));
      for (let channel = 0; channel < 3; channel++) {
        const shift = 16 - channel * 8;
        const from = (ramp[stop] >> shift) & 255;
        const to = (ramp[stop + 1] >> shift) & 255;
        table[light * 3 + channel] = Math.round(from + (to - from) * fraction);
      }
    }
    return table;
  }

  function prepareSheet(source, areas, outfit = false) {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const visorEdges = new Map();
    const pixels = areas.flatMap(area => collectTint(image, ...area, outfit, visorEdges));
    return (table, visorTint) => {
      for (const [i, shade] of pixels) {
        const tint = shade * 3;
        image.data[i] = table[tint];
        image.data[i + 1] = table[tint + 1];
        image.data[i + 2] = table[tint + 2];
      }
      for (const [i, original] of visorEdges) {
        const color = visorTint?.get(original) ?? original;
        image.data[i] = (color >> 16) & 255;
        image.data[i + 1] = (color >> 8) & 255;
        image.data[i + 2] = color & 255;
      }
      const result = canvas.cloneNode();
      result.getContext('2d').putImageData(image, 0, 0);
      return result;
    };
  }

  function create(hero, actions) {
    const tintHero = prepareSheet(hero, [[0, 0, 240, 30], [0, 30, 140, 30], [0, 240, 160, 40], [261, 22, 222, 33]], true);
    const tintActions = prepareSheet(actions, [[0, 0, actions.width, actions.height]], true);
    const sprites = { white: { hero, actions } };
    for (const [name, ramp] of Object.entries(ramps)) {
      const table = shadeTable(ramp);
      const visorTint = visorTints[name];
      sprites[name] = { hero: tintHero(table, visorTint), actions: tintActions(table, visorTint) };
    }
    return sprites;
  }

  function drawPortrait(canvas, sheet, knockedOut) {
    const size = 13;
    if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    // Crop through the helmet edges to keep the visor readable at HUD size.
    ctx.drawImage(sheet, 84, 3, size, size, 0, 0, size, size);
    if (!knockedOut) return;
    ctx.fillStyle = '#334c62';
    ctx.fillRect(1, 6, 11, 5);
    ctx.fillStyle = '#a0e4ec';
    ctx.fillRect(1, 7, 11, 3);
    ctx.fillStyle = '#101b24';
    for (const left of [1, 7]) {
      for (let row = 0; row < 5; row++) {
        ctx.fillRect(left + row, 6 + row, 1, 1);
        ctx.fillRect(left + 4 - row, 6 + row, 1, 1);
      }
    }
  }

  return { create, victoryFrame, drawPortrait };
})();
