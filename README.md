# Periodicity

Periodicity is a real-time astronomical and calendrical sandbox built on Three.js. The player roams a world whose skies, weather and climate are synthesised from epicycle signal graphs, and can open a fully procedural dashboard (no HTML UI) at any time to adjust the world's parameters.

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

## Project structure

```
src/
  render/
    component.ts   # MaterialUI component system (the root is a View/ViewGroup; attachHost owns the host)
    event.ts       # unified input events: single/double/right click, drag, long press (mouse and touch)
    bind.ts        # Proxy data binding: useReference / useAttribute / useFunction
    overlay.ts     # full-screen dashboard (component-based HUD + Settings/Time/Compass pages)
    pipeline.ts    # render pipeline (resolution + none/msaa/fxaa/smaa anti-aliasing)
    task.ts        # scheduling utilities
  astronomy/       # skies, calendar, weather, precipitation, wind, fire, lightning, god rays, dew
  mathematics/     # complex numbers, epicycles, signal graphs, ganzhi, periodic functions, scoring
  geography/       # biomes, terrain, trees, plants, flowers, mountains
  camera/          # camera and time
  material/        # shader materials
  main.ts          # entry point (freeze semantics, settings persistence, input binding)
scripts/
  math-smoke.ts    # mathematics smoke test
  component-sim.mjs# headless simulation of the component system
  ui-layout-sim.mjs# headless simulation of the dashboard
```

## MaterialUI component system (render/component.ts)

The root container is a `View` / `ViewGroup` itself: any view that calls `attachHost()` becomes the root and takes ownership of the scene, camera, renderer, pointer events and layer allocation. Components include:

- **Layouts**: `FrameLayout` (overlap layout — its children array is the layer queue: later children cover earlier ones, `bringToFront` moves a child to the tail), `LinearLayout`, `ConstraintLayout`, `CoordinatorLayout`, `ViewPager`, `TabLayout`
- **Visual**: `IconView` (Google Material Symbols icon font), `ImageView`, `TextView`, `BackgroundView`, `ForegroundView`, `RippleView`, `CardView`, `SpinnerView`, `ContrastView` (background/text/foreground take the contrast colour of the underlying element, `ratio` scales the contrast)
- **Controls**: `ButtonView`, `TextInputView`, `NumberPicker`, `SeekView`, `DropdownView`, `Select`, `AutoCompleteView`, `FloatButtonView`, `SnackBar`, `MenuView`, `PopUpView`, `DialogView`
- **Collections**: `RecyclerView` (virtualised scrolling list), `TableView` (ColumnView/RowView/CellView), `ThemeView` (theme configuration + built-in dropdown)

Conventions:

- Every component except `IconView` has an `icon` property (an `IconView`)
- Whenever no background/foreground colour is set, the background/foreground is **transparent**
- Views with a transparent background (`setTransparentBackground`) pass hits through to the views behind them until an opaque one is reached
- `Window.resize` is captured and a Resize event is dispatched; registered components re-measure
- Unified input events (event.ts) bind directly to components: `setOnSingleClickListener` / `setOnDoubleClickListener` / `setOnRightClickListener` / `setOnLongPressListener` / `setOnDragListener`

## Coding conventions

- Use **arrow functions** everywhere (the `function` keyword is forbidden, to avoid `this` ambiguity)
- Use `(void 0)` for undefined values (e.g. `a === (void 0)`)
- No compatibility export aliases for misspelt names; correct the spelling instead

## Verification

- `npm run test:math`: smoke test for the mathematics core (complex numbers, epicycles, signals, calendar, biomes)
- `node scripts/component-sim.mjs`: headless simulation of the component system (layer queue, hit testing, layouts, unified events, data binding)
- `node node_modules/tsx/dist/cli.mjs scripts/ui-layout-sim.mjs`: headless simulation of the dashboard (page toggling, settings sync and interaction, compass rebuild)
- `npm run build`: `tsc --noEmit` + Vite production build
