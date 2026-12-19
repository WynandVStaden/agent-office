// Office sprites: the night office as original pixel art, drawn with cached sprites from pixels.js.
// All art is authored at 1x and drawn at a whole-number scale (artScale) with positions snapped to
// device pixels, so it stays crisp on a laptop and in a headset. No per-frame gradients, no blur:
// glows and the vignette are cached canvases, text plates are cached canvases.
//
// Coordinates are CSS pixels. The context may carry a devicePixelRatio transform (as app.js sets);
// sprites are baked at the device scale and blitted 1:1.
//
// A thin facade: the art lives in sprites/*.js. `import * as S from "./sprites.js"` keeps working.
export { artScale, setDpr } from "./sprites/base.js";
export * from "./sprites/interior.js";
export * from "./sprites/workers.js";
export * from "./sprites/effects.js";
export * from "./sprites/text.js";
