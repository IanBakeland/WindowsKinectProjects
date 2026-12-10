// ─── WGSL sources of the WebGPU field ───────────────────────────────────────
// There is no bundler to inline them, so they are fetched once, when the WebGPU field is first imported
// (top-level await). The WebGL2 field never imports this.
const NAMES = ['noise', 'sim', 'particles', 'glow', 'reveal', 'sprite', 'folds', 'grade', 'composite', 'density'];

export const code = Object.fromEntries(await Promise.all(NAMES.map(async name => {
  const res = await fetch(new URL(`./shaders/${name}.wgsl`, import.meta.url));
  if (!res.ok) throw new Error(`could not load ${name}.wgsl (${res.status})`);
  return [name, await res.text()];
})));
