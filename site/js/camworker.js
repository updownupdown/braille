// Runs the camera reader off the main thread so the page stays smooth while frames are read.
import { readLine } from './camread.js';

self.onmessage = (e) => {
  const { id, grey, w, h, opts } = e.data;
  let r;
  try { r = readLine(grey, w, h, opts); } catch (err) { r = { ok: false, hint: 'look', error: String(err) }; }
  self.postMessage({ id, r });
};
