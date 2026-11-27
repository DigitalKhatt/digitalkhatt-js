import { loadDigitalKhatt } from '../wasm/load-fonts.js';

const assets = new URL('../wasm/assets/', import.meta.url);

export default {
  promise: loadDigitalKhatt(assets, ['madina']).then(({ layouts }) => layouts.madina),
  clearCanvas(ctx) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  },
};
