// ─── The product library for the WebGPU field ───────────────────────────────
// Ported from TouchWall (src/shared/library.js, src/wall/photos.js):
//   photos/photos.csv   id,file,group,group_id,…  (one row per photo, sorted per group)
//   photos/groups.csv   group_id,group,start,count (a group = photo ids start .. start + count - 1)
//   photos/colors.csv   id,r,g,b,sat,lum,need      (each product's own colour, 0..1: materials.js matches it
//                                                   to the web under a person)
//   photos/cutout/NNN.webp  the product without its background: the mould of a material (reveal.wgsl)
//   photos/depth/NNN.webp   per cut-out R depth, G shade lit from the top left, B how flat the photo is
// Pixels are copied as they are (no colour-space conversion), like TouchDesigner, which samples the image
// values directly in the shader. The WebGL2 field uses src/photos.js instead (photos only).
import * as THREE from 'three/webgpu';

const FOLDER = new URL('../photos/', import.meta.url);

// Small CPU copies (THUMB × THUMB RGBA per image, top row first, the same pixels the GPU gets), so
// materials.js can tell which colour a form shows where a person stands.
export const THUMB = 64;

// → { photos: [{ id, file, groupId }], groups: [{ id, start, count }], colours: [{ id, r, g, b, sat, lum }] }
export async function loadLibrary() {
  const [photos, groups, colours] = await Promise.all(['photos.csv', 'groups.csv', 'colors.csv'].map(async name =>
    rows(await (await fetchOk(new URL(name, FOLDER))).text())));
  return {
    photos: photos.map(p => ({ id: +p.id, file: p.file, groupId: +p.group_id })).sort((a, b) => a.id - b.id),
    groups: groups.map(g => ({ id: +g.group_id, start: +g.start, count: +g.count })).sort((a, b) => a.id - b.id),
    colours: colours.map(c => ({ id: +c.id, r: +c.r, g: +c.g, b: +c.b, sat: +c.sat, lum: +c.lum })),
  };
}

// The three texture arrays (layer = photo id) and the thumbnails of the photos and cut-outs.
// size = 512, like TouchDesigner's photo_lib: 213 layers of 512² RGBA are ~223 MB of GPU memory each.
export async function loadTextures(photos, size, contrast) {
  const name = p => String(p.id).padStart(3, '0') + '.webp';
  const [photo, cut, depth] = await Promise.all([
    loadImages(photos.map(p => p.file), size, false, contrast),
    // premultiplied so filtering never bleeds the removed background into the edge, and stored bottom row
    // first (v up), as reveal.wgsl reads them
    loadImages(photos.map(p => 'cutout/' + name(p)), size, true, 0),
    loadImages(photos.map(p => 'depth/' + name(p)), size, true, 0),
  ]);
  return {
    photo: photo.texture, cut: cut.texture, depth: depth.texture,
    look: { photos: photo.thumbs, cuts: cut.thumbs, size: THUMB },
  };
}

// White products on a white studio background have all their tones between light grey and white: in the
// web they read as a flat grey cloud. This stretches each photo's product tones (the 2nd..98th percentile of
// brightness, ignoring the white background) to the full range, at most 3×, mixed in by `amount` (0..1).
// Photos that already use the full range hardly change. px = RGBA bytes of one photo, changed in place.
function stretchContrast(px, amount) {
  if (amount <= 0) return;
  const hist = new Uint32Array(256);
  let n = 0;
  for (let j = 0; j < px.length; j += 16) {   // every 4th pixel is plenty for the statistics
    const r = px[j], g = px[j + 1], b = px[j + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx >= 245 && mx - mn <= 12) continue;   // the studio background
    hist[(0.299 * r + 0.587 * g + 0.114 * b + 0.5) | 0]++;
    n++;
  }
  if (n < 25) return;   // (almost) nothing but background
  const level = q => {
    let sum = 0;
    for (let v = 0; v < 256; v++) if ((sum += hist[v]) >= q * n) return v;
    return 255;
  };
  let lo = level(0.02);
  const hi = level(0.98);
  // at most 3×: a narrow range is widened mostly on the side with room, so a light photo gains depth
  // downwards and its whites stay white (a dark photo the other way round)
  const width = Math.max(hi - lo, 85);
  lo -= (width - (hi - lo)) * ((lo + hi) / 2 / 255);
  const lut = new Uint8ClampedArray(256);   // per byte value: 256 sums instead of 786 000
  for (let v = 0; v < 256; v++) lut[v] = v + (Math.min(Math.max(((v - lo) * 255) / width, 0), 255) - v) * amount;
  for (let j = 0; j < px.length; j += 4) {
    px[j] = lut[px[j]]; px[j + 1] = lut[px[j + 1]]; px[j + 2] = lut[px[j + 2]];
  }
}

async function loadImages(files, size, premultiplyAndFlip, contrast) {
  // a texture array needs at least one layer; without it WebGPU fails with an unclear error
  if (!files.length) throw new Error('photos.csv lists no photos');
  const bitmaps = await Promise.all(files.map(async f => createImageBitmap(
    await (await fetchOk(new URL(f, FOLDER))).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })));

  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (premultiplyAndFlip) ctx.setTransform(1, 0, 0, -1, 0, size);
  const layerBytes = size * size * 4;
  const data = new Uint8Array(layerBytes * files.length);
  const thumbs = new Uint8Array(THUMB * THUMB * 4 * files.length);
  bitmaps.forEach((bitmap, i) => {
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(bitmap, 0, 0, size, size);   // stretched to a square, like TouchDesigner
    const px = ctx.getImageData(0, 0, size, size).data;   // straight (not premultiplied) alpha
    stretchContrast(px, contrast);
    if (premultiplyAndFlip) {
      for (let j = 0; j < px.length; j += 4) {
        const a = px[j + 3];
        px[j] = (px[j] * a + 127) / 255; px[j + 1] = (px[j + 1] * a + 127) / 255; px[j + 2] = (px[j + 2] * a + 127) / 255;
      }
    }
    data.set(px, i * layerBytes);
    thumbs.set(thumbnail(px, size, premultiplyAndFlip), i * THUMB * THUMB * 4);
    bitmap.close();
  });

  const texture = new THREE.DataArrayTexture(data, size, size, files.length);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, thumbs };
}

// THUMB × THUMB nearest-pixel copy, top row first (flipped = the image is stored bottom up)
function thumbnail(px, size, flipped) {
  const out = new Uint8Array(THUMB * THUMB * 4);
  const step = size / THUMB;
  for (let ty = 0; ty < THUMB; ty++) {
    const sy = Math.floor((ty + 0.5) * step), row = flipped ? size - 1 - sy : sy;
    for (let tx = 0; tx < THUMB; tx++) {
      const j = (row * size + Math.floor((tx + 0.5) * step)) * 4;
      out.set(px.subarray(j, j + 4), (ty * THUMB + tx) * 4);
    }
  }
  return out;
}

// CSV → objects. photos.csv and groups.csv quote names with commas ("Heating, air conditioning") and may
// escape quotes as "". Rows with the wrong number of fields are skipped instead of shifting every column.
function rows(text) {
  const table = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); table.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); table.push(row); }
  const [header, ...lines] = table.filter(r => r.some(v => v !== ''));
  return lines.filter(r => r.length === header.length).map(r => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url} (${res.status})`);
  return res;
}
