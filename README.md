# Normal Zone Online

Recently, my 3-year-old daughter discovered my old iPod touch. It still had Bomberman Touch 2 installed, and she fell in love with it.

I used to play the Japanese version of Bomberman Online and later the Korean Mgame version. Loved Bomberman. (:

So I spent $50 on AI tokens to see if I could bring that feeling back in a browser.

**[Play at bm.upsidesmile.com](https://bm.upsidesmile.com/)**

[![A looping gameplay clip showing flying bombs, chain reactions, and a victory dance](https://bm.upsidesmile.com/normal-zone.gif)](https://bm.upsidesmile.com/)

Online multiplayer for up to six people in the same match. Solo is practice for the mechanics, so bring a friend.

No login, no download, no ads. Just nostalgia.

If people play it, I might keep working on it in my free time. Either way, I had fun seeing how far I could push AI today.

## Controls

- **WASD** or **arrow keys** to move
- **Space** to plant or throw
- **Z** to punch
- On touchscreens, use the D-pad and the Plant and Punch buttons.

## Run it locally

Install Node.js 20 or newer, then run these commands from the repository.

```sh
npm ci
npm start
```

Open [localhost on port 3000](http://localhost:3000). Use **Copy invite link** to open the same match in another tab. For online play, deploy the Node server behind HTTPS with WebSocket forwarding at `/play`. Set `PUBLIC_ORIGIN` to your public HTTPS origin. To use a shared entry point that fills an existing match first, set `DEFAULT_GAME` to a 32-character lowercase hexadecimal ID. Set `SCORE_FILE` to a writable, persistent path for player names and scores.

Run `npm test` for the simulation, rendering, and networking checks.

## License

The game code, replacement pixel art, and synth loop in this repository are under the [MIT License](LICENSE). The bundled [Press Start 2P font](public/assets/PressStart2P-OFL.txt) is under the SIL Open Font License 1.1.

The gameplay GIF is hosted on the playtest site. The repository uses its own art and audio.
