// ─── Product photos → one GPU texture array (layer = photo id) ──────────────
// photos/photos.csv lists the 213 A@W product photos (id,file,group,…, sorted by id). Every photo is
// stretched to size × size, like TouchDesigner's photo_lib, and copied without colour conversion:
// the shader samples the JPEG values as they are.
import * as THREE from 'three/webgpu';

const FOLDER = new URL('../photos/', import.meta.url);

export async function loadPhotoTexture(size) {
  const csv = await fetchOk(new URL('photos.csv', FOLDER)).then(r => r.text());
  // id and file never contain commas, so the second field is always the file name
  const files = csv.trim().split(/\r?\n/).slice(1).map(line => line.split(',')[1]).filter(Boolean);
  if (!files.length) throw new Error('photos.csv lists no photos');   // a texture array needs ≥ 1 layer

  const bitmaps = await Promise.all(files.map(async f =>
    createImageBitmap(await (await fetchOk(new URL(f, FOLDER))).blob(),
      { resizeWidth: size, resizeHeight: size, colorSpaceConversion: 'none' })));
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const layer = size * size * 4, data = new Uint8Array(layer * files.length);
  bitmaps.forEach((bitmap, i) => {
    ctx.drawImage(bitmap, 0, 0);
    data.set(ctx.getImageData(0, 0, size, size).data, i * layer);
    bitmap.close();
  });

  const tex = new THREE.DataArrayTexture(data, size, size, files.length);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url} (${res.status})`);
  return res;
}
