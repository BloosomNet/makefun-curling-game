# Granite & Glass — Curling Club

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/BloosomNet/makefun-curling-game/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/BloosomNet/makefun-curling-game/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

An original top-down curling game. Skip the Ember rink against the Frost AI
over four ends, eight stones a side per end. The sheet, house, both teams'
stones, brush trail, end, hammer and score are all on screen.

## Play

Serve `game/` with any static file server and open `game/index.html` in a
desktop browser. No network requests, no build step, no dependencies.
Sounds are generated with WebAudio; art is drawn on canvas.

- **Mouse** — aim · **A/D or ←/→** — fine line
- **W/S, ↑/↓ or wheel** — weight (the dotted path previews the settle point)
- **Q/E** — curl / rotation; the stone bends late as it slows
- **Space / Enter / RELEASE button** — deliver the stone
- **Hold mouse or Space** — sweep: cuts friction, straightens curl, leaves a
  polished brush trail
- **1–4** — call a draw, guard, takeout or freeze preset
- **H** help · **P** pause · **M** mute · **R** restart

Closest stones to the button score; stones must cross the hog line and stay
in bounds. The hammer (last stone) passes to the team that did not score,
and stays put after a blank end. The Frost skip reads the house and calls
draws, guards, takeouts and freezes of its own.

## Entry layout

- `game/` — the static game (`index.html`, `src/main.js`, `src/audio.js`)
- `main.ts` — hands the game in: copies `game/` and `screenshots/` to the
  output and writes `dossier.json` via `vendor/makefun-game.ts`
- `screenshots/` — real renders of the game (`?shot=cover|aim|sweep|end`)
- `serve.ts` — local static server for trying it (`node serve.ts`)
