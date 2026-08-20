# Periodicity

Periodicity is a real-time astronomical and calendrical sandbox built on Three.js. The player roams a world whose skies, weather and climate are synthesised from epicycle signal graphs, and can open HTML panels at any time to adjust the world's parameters.

## Quick start

```bash
npm install
npm run dev          # Vite development server
npm run build        # tsc type-check + production build
npm run test:math    # mathematics smoke test (tsx)
```

In game:

- `WASD` to move, `Shift` to run, `Space` to jump, mouse to look around
- `` ` `` opens the Settings panel · `C` the Compass panel · `T` the Time panel
- While any panel is open the world freezes (time and rendering pause); it resumes when the panel closes

## UI architecture

The whole interface is built with **HTML + `<dialog>` + CSS** full-screen windows (native `range`/`select`/`checkbox`/`button` controls); events are handled by Three.js and the HTML defaults. Epicycle chains are drawn on 2D canvases.

- `render/overlay.ts` — the dashboard: HUD (corner buttons, top calendar bar, ten-stem probabilities, epicycle chain animations, key hints) plus Settings / Time / Compass `<dialog>` windows
- `render/pipeline.ts` — the render pipeline (resolution + none/msaa/fxaa/smaa anti-aliasing)
- `render/bind.ts` — Proxy data binding: `useReference` / `useAttribute` / `useFunction`

## Project structure

```
src/
  render/
    overlay.ts     # HTML dashboard (HUD + three <dialog> windows)
    pipeline.ts    # render pipeline (resolution + anti-aliasing)
    bind.ts        # Proxy data binding (useReference/useAttribute/useFunction)
    task.ts        # scheduling utilities
  astronomy/       # skies, calendar, weather, precipitation, wind, fire, lightning, god rays, dew
  mathematics/     # complex numbers, epicycles, signal graphs, ganzhi, periodic functions, scoring
  geography/       # biomes, terrain, trees, plants, flowers, mountains
  camera/          # camera and time
  material/        # shader materials
  main.ts          # entry point (freeze semantics, settings persistence, input binding)
scripts/
  math-smoke.ts    # mathematics smoke test
```

## Coding conventions

- Use **arrow functions** everywhere (the `function` keyword is forbidden, to avoid `this` ambiguity)
- Use `(void 0)` for undefined values (e.g. `a === (void 0)`)
- No compatibility export aliases for misspelt names; correct the spelling instead

## Verification

- `npm run test:math`: smoke test for the mathematics core (complex numbers, epicycles, signals, calendar, biomes)
- `npm run build`: `tsc --noEmit` + Vite production build
