'use strict';

class ArenaRenderer {
  constructor(canvas, DATA, art, palettes, { stages = {} } = {}) {
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.imageSmoothingEnabled = false;
    const T=20,COLS=21,ROWS=13;
    const { mergeFlame, FLAME_SECONDS: FLAME, FLAME_ACTIVE_SECONDS: ACTIVE, FIRE_REPLAY_SECONDS: MAX_FIRE_LAG } = BomberSim;
    const { ROCK_SHADOW_SECONDS, KO_FRAMES, KO_FRAME_SECONDS } = BomberSim;
    const ITEM={1:{x:0},2:{x:20},3:{x:40},12:{x:220},101:{key:'glove'},102:{key:'punch'}};
    const onGround=b=>!b.air;
    const cellKey=(c,r)=>r*COLS+c;
    const wrap=(n,len)=>((n%len)+len)%len;
    const terrain = document.createElement('canvas');
    terrain.width = canvas.width;
    terrain.height = canvas.height;
    const tiles = terrain.getContext('2d', { alpha: false });
    tiles.imageSmoothingEnabled = false;
    const standard = { permanent: [0, 0], breakable: [0, T] };
    let previousMap, previousStage;
    let game;
    let inputStep;
    const WALK_FRAME_MS = 90, STEP_CHAIN_MS = 240;
    const flashes = new Map();
    const MIN_HOT = .10, CATCHUP_FADE = .08;
    let fireRound;

    this.observeStep = (id, dir, at) => {
      const chained = inputStep?.id === id && at - inputStep.at <= STEP_CHAIN_MS;
      const foot = chained && inputStep.foot === 1 ? 3 : 1;
      inputStep = { id, dir, at, foot };
    };
    this.clearStep = () => { inputStep = undefined; };

    function waveKey(wave) {
      if (wave.id != null) return wave.id;
      const origin = wave.origins?.[0] || wave.tiles[0];
      return wave.born + '/' + cellKey(origin.c, origin.r);
    }

    // A WebSocket delivery burst can contain both the creation and the
    // removal of a blast between two paints. Keep its confirmed geometry.
    this.observeFire = (waves, round, serverTime, reset = false) => {
      if (round !== fireRound || reset) flashes.clear();
      fireRound = round;
      const now = performance.now();
      for (const flash of flashes.values()) flash.inPacket = false;
      for (const wave of waves) {
        if (!wave.tiles.length || serverTime - wave.born > MAX_FIRE_LAG) continue;
        const key = waveKey(wave);
        const flash = flashes.get(key) || { wave, receivedAt: now, firstPaint: null };
        flash.inPacket = true;
        flashes.set(key, flash);
      }
    };
    this.clearFire = () => flashes.clear();

    function fireToDraw(fire, visualTime) {
      const draws = new Map();
      for (const wave of fire) {
        if (!wave.tiles.length) continue;
        const age = Math.max(0, visualTime - wave.born);
        if (age < FLAME) draws.set(waveKey(wave), { wave, age });
      }
      const now = performance.now();
      for (const [key, flash] of flashes) {
        const age = visualTime - flash.wave.born;
        if (flash.firstPaint === null && (now - flash.receivedAt > MAX_FIRE_LAG * 1000 || age > MAX_FIRE_LAG)) {
          flash.firstPaint = -Infinity;
        }
        flash.firstPaint ??= now;
        const elapsed = (now - flash.firstPaint) / 1000;
        if (elapsed >= MIN_HOT + CATCHUP_FADE) {
          // Repeated full/overlapping snapshots must not replay a seen wave.
          if (!flash.inPacket && (age > MAX_FIRE_LAG || now - flash.receivedAt > MAX_FIRE_LAG * 1000)) flashes.delete(key);
          continue;
        }
        const cap = elapsed < MIN_HOT ? ACTIVE - MIN_HOT + elapsed
          : ACTIVE + (FLAME - ACTIVE) * (elapsed - MIN_HOT) / CATCHUP_FADE;
        // Timely packets use their original animation time. A late blast
        // gets a short flash only on the canvas, never in collision state.
        draws.set(key, { wave: flash.wave, age: Math.min(draws.get(key)?.age ?? Infinity, cap) });
      }
      return draws.values();
    }
    function drawObstacle(context, [sx, sy, source = 'tiles'], frame, x, y) {
      context.drawImage(art[source], sx + frame * T, sy, T, T, x, y, T, T);
    }

    function drawTerrain(map, stage) {
      // Snapshots reuse the grid until a bush changes or a new round starts.
      if (map !== previousMap || stage !== previousStage) {
        const background = stage.backgroundY == null ? art.ground : art.stageGround;
        const top = stage.backgroundY ?? 0;
        tiles.drawImage(background, 0, top, terrain.width, terrain.height, 0, 0, terrain.width, terrain.height);
        for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
          const tile = map[r][c];
          const inside = r > 0 && c > 0 && r < ROWS - 1 && c < COLS - 1;
          if (tile === 2) {
            drawObstacle(tiles, stage.breakable, 0, c * T, r * T + 10);
          } else if (tile === 1 && inside) {
            drawObstacle(tiles, stage.permanent, 0, c * T, r * T + 10);
          }
        }
        previousMap = map;
        previousStage = stage;
      }
      ctx.drawImage(terrain, 0, 0);
    }
    function sprite(id,x,y,style='ground',sheet=art.hero){
      const f=DATA.frames[id];if(!f)return;
      const [sx,sy,w,h]=f;
      ctx.drawImage(sheet,sx,sy,w,h,Math.round(x-w/2),Math.round(style==='ground'?y+8-h:y-h/2),w,h);
    }
    // Atlas rows follow the previews: Up, Right, Down, Left for each move.
    const ACTION_ROWS={up:0,right:1,down:2,left:3};
    const ACTION_TIMING={throw:[.034,.077,.14,.196,.245],punch:[.025,.105,.148,.181,.22]};
    function actionFrame(p,now){
      const a=p.action;
      if(!a||p.stun>now||p.dir!==a.dir)return null;
      const frame=ACTION_TIMING[a.kind].findIndex(end=>now-a.born<end);
      return frame<0?null:{col:frame+1,row:ACTION_ROWS[a.dir]+(a.kind==='punch'?4:0)};
    }
    function airPosition(a){
      const t=a.age/a.duration;
      // Ease the sprite out of contact without changing the flight clock or fuse.
      const windup=a.laps?0:(a.kind==='throw'?.077:.042)/a.duration;
      const release=a.kind==='throw'?.075:.05;
      let u=t;
      if(windup)u=t<windup?release*t/windup:release+(t-windup)*(1-release)/(1-windup);
      const x=wrap((a.c+(a.toC-a.c)*u+.5)*T,COLS*T);
      const y=wrap((a.r+(a.toR-a.r)*u+.5)*T,ROWS*T);
      const scoop=windup&&a.kind==='throw'?Math.max(0,1-Math.abs(t-windup)/windup)*6:0;
      const rise=Math.sin(Math.PI*u)*(a.kind==='punch'&&!a.laps?11:a.height)+scoop;
      return { x, y, rise, behind: a.dy === -1 && a.laps === 0 };
    }
    function drawAir({ x, y, rise }){
      ctx.fillStyle='#06140960';ctx.beginPath();ctx.ellipse(x,y+5,6,2,0,0,Math.PI*2);ctx.fill();
      sprite(38,x,y-rise,'center');
    }
    const rockShadows = [
      { rows: [3, 5, 3], opacity: .36 },
      { rows: [5, 7, 9, 5], opacity: .48 },
      { rows: [7, 11, 13, 11, 7], opacity: .57 },
      { rows: [11, 15, 17, 19, 17, 15, 11], opacity: .68 },
    ];
    function rockShadow(rock, now) {
      const progress = 1 - (rock.at - now) / ROCK_SHADOW_SECONDS;
      const index = progress < .22 ? 0 : progress < .48 ? 1 : progress < .75 ? 2 : 3;
      const { rows, opacity } = rockShadows[index];
      const x = rock.c*T + 10, y = rock.r*T + 16 - Math.floor(rows.length / 2);
      ctx.fillStyle = '#09110c';
      ctx.globalAlpha = opacity;
      rows.forEach((width, row) => ctx.fillRect(x - Math.floor(width / 2), y + row, width, 1));
      ctx.globalAlpha = 1;
    }
    const gravel = [[-1,30,37,2], [1,36,34,3], [-1,46,39,3], [1,47,43,2], [-1,59,24,2], [1,61,29,2]];
    function drawRush(rush, now, finished, permanent) {
      if (!finished) for (const { c, r, at } of rush.falling) {
        const progress = Math.min(1, 1 + (now - at) / .61);
        if (progress < 0) continue;
        const y = Math.round(-35 + (r*T + 35) * progress ** 1.85);
        drawObstacle(ctx, permanent, 0, c*T, y);
      }
      for (const { c, r, at } of rush.impacts) {
        const age = now - at;
        if (age < 0 || age >= .28) continue;
        ctx.globalAlpha = 1 - age/.28;
        gravel.forEach(([side, vx, vy, size], i) => {
          ctx.fillStyle = i%2 ? '#d1c07c' : '#99895c';
          const x = Math.round(c*T + 10 + side * (5 + vx * age));
          const y = Math.round(r*T + 15 - vy * age + 118 * age * age + i%3);
          ctx.fillRect(x, y, size, size);
        });
        ctx.globalAlpha = 1;
      }
    }
    function drawItem(pickup, x, y, landingFlash = false) {
      const item = ITEM[pickup.item];
      const custom = pickup.maxPower ? art[landingFlash ? 'maxPickupFlash' : 'maxPickup'] : art[item.key];
      if (custom) ctx.drawImage(custom, x, y, 18, 18);
      else ctx.drawImage(art.items, item.x, 0, 20, 20, x, y, 18, 18);
    }
    function drawScatteredItem(item, now) {
      const { c, r, startAt } = item.scatter;
      const progress = (now - startAt) / (item.visibleAt - startAt);
      const x = Math.round(T * (c + (item.c - c) * progress) + 1);
      const y = Math.round(T * (r + (item.r - r) * progress) + 1);
      const rise = Math.round(Math.sin(Math.PI * progress) * 22);
      ctx.fillStyle = '#0b160b70';
      ctx.beginPath();
      ctx.ellipse(x+9, y+15, 5, 1.6, 0, 0, Math.PI*2);
      ctx.fill();
      drawItem(item, x, y - rise);
    }
    function render(state, winner=null, resultElapsed=0){
      game=state;
      const frameTime = performance.now();
      const visualTime=game.time+resultElapsed;
      const stage = Object.hasOwn(stages, game.stage) ? stages[game.stage] : standard;
      drawTerrain(game.map, stage);
      ctx.save();ctx.translate(0,10);
      for(const v of game.loot){
        if (v.visibleAt <= (v.scatter ? visualTime : game.time)) {
          const goldPulse = v.maxPower && (visualTime - v.visibleAt) % 1.25 < .14;
          drawItem(v, v.c*T+1, v.r*T+1, goldPulse);
        }
      }
      for(const b of game.bombs){
        if(!onGround(b))continue;
        const age=game.time-b.born;const step=Math.floor(age/(age>1.75?.073:.13))%4;
        const c=b.c+(b.slide?b.slide.dx*b.slide.f:0),r=b.r+(b.slide?b.slide.dy*b.slide.f:0);
        const x = (c+.5)*T, y = (r+.5)*T;
        if (b.stoppedAt != null && Math.floor(Math.max(0, game.time - b.stoppedAt) / .05) % 2 === 0) {
          ctx.fillStyle = '#ffd783b0';
          ctx.beginPath();
          ctx.ellipse(x, y+5, 10, 3, 0, 0, Math.PI*2);
          ctx.fill();
        }
        sprite([37,38,39,38][step],x,y,'center');
      }
      // Even separately ignited waves share one drawn tile where they overlap.
      const visible=new Map();
      for(const {wave:f,age} of fireToDraw(game.fire,visualTime)){
        const hot=age<ACTIVE;
        for(const z of f.tiles){
          if (game.map[z.r]?.[z.c] === 1) continue;
          const key=cellKey(z.c,z.r),prev=visible.get(key);
          if(!prev||(hot&&!prev.hot)||(!hot&&!prev.hot&&age<prev.age))visible.set(key,{z,age,hot});
          else if(hot&&prev.hot)visible.set(key,{z:mergeFlame(prev.z,z),age:Math.min(prev.age,age),hot});
        }
      }
      for(const {z,age,hot} of visible.values()){
          const phase=age<.045?1:age<.10?2:age<.22?3:2;
          const x=(z.c+.5)*T,y=(z.r+.5)*T;
          if(!hot){
            const pct=(age-ACTIVE)/(FLAME-ACTIVE);
            ctx.globalAlpha=Math.max(0,.68*(1-pct));
            const size=Math.round(12-6*pct);
            ctx.drawImage(art.hero,180,120,20,20,Math.round(x-size/2),Math.round(y-size/2),size,size);
            ctx.globalAlpha=1;
            continue;
          }
          const horizontal=Math.abs(Math.cos(z.angle))>.5;
          const side=z.kind==='center'?'center':z.kind==='bar'?(horizontal?'horizontal':'vertical'):horizontal?(Math.cos(z.angle)>0?'right':'left'):(Math.sin(z.angle)>0?'down':'up');
          const [sx,sy]={center:[0,60],horizontal:[160,60],vertical:[160,80],right:[80,80],left:[80,60],down:[0,100],up:[0,80]}[side];
          ctx.drawImage(art.hero,sx+20*phase,sy,20,20,x-10,y-10,20,20);
      }
      for(const z of game.debris){
        if(visualTime>=z.opensAt)continue;
        const n=Math.min(5,1+Math.floor((visualTime-z.born)/.075));
        drawObstacle(ctx,stage.breakable,n,z.c*T,z.r*T);
      }
      for(const z of game.itemBurns){
        const frame=DATA.itemBurn[Math.floor((visualTime-z.born)/.06)];
        if(frame)ctx.drawImage(art.items,...frame,z.c*T,z.r*T,20,20);
      }
      if (game.rush && !game.result) for (const rock of game.rush.falling) rockShadow(rock, visualTime);
      const flying = game.bombs.filter(b => b.air).map(b => airPosition(b.air));
      const winners = game.winnerTeam != null ? game.players.filter(p => p.life && p.team === game.winnerTeam) :
        winner ? [winner] : [];
      for (const bomb of flying) if (bomb.behind) drawAir(bomb);
      const players = [...game.players].sort((a,b)=>a.y-b.y || a.id-b.id);
      for(const p of players){
        if(!winners.includes(p) && (p.life || p.stun>visualTime)) drawPlayer(p,visualTime,stage.permanent,frameTime);
      }
      for (const bomb of flying) if (!bomb.behind) drawAir(bomb);
      if (game.rush) drawRush(game.rush, visualTime, !!game.result, stage.permanent);
      for (const v of game.loot) {
        if (v.scatter && v.scatter.startAt <= visualTime && visualTime < v.visibleAt) drawScatteredItem(v, visualTime);
      }
      for (const champion of winners) drawWinner(champion, resultElapsed);
      ctx.restore();
    }

    function drawWinner(champion, elapsed) {
      const feet = champion.y + 8;
      // The ground layer is translated down 10 pixels.
      const { sx, sy, w, h, dx, dy } = PlayerPalette.victoryFrame(elapsed, feet + 10);
      const sheet = palettes[champion.color].hero;
      ctx.drawImage(sheet, sx, sy, w, h, Math.round(champion.x + dx), Math.round(feet + dy), w, h);
    }

    function drawPlayer(p,now,permanent,frameTime){
      const palette=palettes[p.color] || palettes.white;
      if (!p.life && p.knockout) {
        const frame = Math.max(0, Math.floor((now - p.stunStartedAt) / KO_FRAME_SECONDS + 1e-8));
        if (frame >= KO_FRAMES) return;
        const rock = p.knockout === 'rock';
        const nudge = rock ? [0, 2, 5, 8, 11, 13, 14][frame] : 0;
        ctx.drawImage(palette.hero, frame*20, 30, 20, 30, Math.round(p.x)-10, Math.round(p.y)+8-30+nudge, 20, 30);
        // The block settles in front of the opaque KO frames.
        if (rock) drawObstacle(ctx, permanent, 0, Math.floor(p.x/T)*T, Math.floor(p.y/T)*T);
        return;
      }
      const dirs={down:1,left:0,right:2,up:3};
      let id;
      if(p.stun>now){
        // Older snapshots used a 1.15s stun for every hit and only sent the deadline.
        const started = p.stunStartedAt ?? (p.stun - 1.15);
        const frame = Math.floor(Math.max(0, now - started) / .095);
        id = DATA.dizzy[frame % DATA.dizzy.length];
      } else {
        const step = inputStep?.id === p.id && !game.result ? inputStep : null;
        const age = step ? frameTime - step.at : Infinity;
        const tapping = age < WALK_FRAME_MS;
        const walk = DATA.walk[dirs[tapping ? step.dir : p.dir]];
        if (tapping) id = walk[step.foot];
        else if (p.walking) {
          const frame = step?.dir === p.dir
            ? step.foot + Math.floor(age / WALK_FRAME_MS) : Math.floor(p.walk * 1000 / WALK_FRAME_MS);
          id = walk[frame % walk.length];
        } else id = walk[0];
      }
      if(p.stun<=now&&p.safe>now&&Math.floor(now*13)%2===0)ctx.globalAlpha=.4;
      const pose=actionFrame(p,now);
      if(pose)ctx.drawImage(palette.actions,pose.col*40,pose.row*44,40,44,Math.round(p.x)-20,Math.round(p.y)-32,40,44);
      else sprite(id,p.x,p.y,'ground',palette.hero);
      ctx.globalAlpha=1;
    }
    this.draw = render;
    this.drawNames = state => {
      ctx.save();
      const nameWidth = T * 1.75;
      ctx.font = '5px "Press Start 2P", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#fff9de';
      ctx.strokeStyle = '#11170e';
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = .8;
      for (const player of state.players) {
        if (!player.life || !player.name) continue;
        let name = player.name;
        const badgeWidth = player.touchAssist ? 6 : 0;
        if (ctx.measureText(name).width > nameWidth - badgeWidth) {
          const letters = [...name];
          do { letters.pop(); name = letters.join('') + '…'; }
          while (letters.length && ctx.measureText(name).width > nameWidth - badgeWidth);
        }
        const half = (ctx.measureText(name).width + badgeWidth) / 2 + 2;
        const x = Math.round(Math.min(canvas.width - half, Math.max(half, player.x)));
        const y = Math.round(Math.max(8, player.y - 13));
        if (badgeWidth) {
          const left = Math.round(x - half + 2);
          ctx.strokeRect(left, y - 6, 4, 6);
          ctx.fillRect(left, y - 6, 4, 6);
          ctx.fillStyle = ctx.strokeStyle;
          ctx.fillRect(left + 1, y - 5, 2, 3);
          ctx.fillStyle = '#fff9de';
        }
        ctx.strokeText(name, x + badgeWidth / 2, y);
        ctx.fillText(name, x + badgeWidth / 2, y);
      }
      ctx.restore();
    };
  }
}
