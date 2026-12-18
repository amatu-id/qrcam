/* Decoder: ZXing C++ (WebAssembly) off the main thread, so the camera picture stays smooth.
   In:  { id, buf, w, h, deep, multi }   Out: { id, list } | { ready } | { error } */
'use strict';
importScripts('zxing/reader.js?v=3.1.9');
const Z = self.ZXingWASM;
const load = Z.prepareZXingModule({
  overrides: { locateFile: (p, pre) => p.endsWith('.wasm') ? 'zxing/' + p + '?v=3.1.9' : pre + p },
  fireImmediately: true
});
load.then(() => postMessage({ ready: true }), e => postMessage({ error: String(e && e.message || e) }));

// Everything the library reads, except the 2 and 5 digit add-ons, which on their own are only noise.
const FORMATS = ['AllMatrix', 'EANUPC', 'DataBar', 'Code128', 'Code39', 'Code93', 'Codabar', 'ITF', 'Telepen', 'DXFilmEdge'];
const LINEAR = new Set(Z.linearBarcodeFormats || Z.LINEAR_BARCODE_FORMATS || []);
const BASE = { formats: FORMATS, tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, maxNumberOfSymbols: 20, textMode: 'HRI' };

const label = f => { try { return Z.formatToLabel(f); } catch { return f; } };
function slim(r) {
  const p = r.position, upc = r.format === 'EAN13' && r.text.length === 13 && r.text[0] === '0';   // UPC-A: 12 digits are printed
  return {
    text: upc ? r.text.slice(1) : r.text, fmt: r.format, sym: r.symbology, label: upc ? 'UPC-A' : label(r.format), linear: LINEAR.has(r.format) || LINEAR.has(r.symbology),
    binary: r.contentType === 'Binary', seq: r.sequenceSize > 1 ? [r.sequenceIndex + 1, r.sequenceSize] : null,
    quad: [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft].map(q => [q.x, q.y])
  };
}

onmessage = async e => {
  const { id, buf, w, h, deep, denoise } = e.data;
  try {
    await load;
    const img = new ImageData(new Uint8ClampedArray(buf), w, h);
    const passes = deep
      ? [{}, { tryDenoise: true }, { binarizer: 'GlobalHistogram' }, { binarizer: 'FixedThreshold' }, { isPure: true }]
      : [denoise ? { tryDenoise: true } : {}];
    let list = [];
    for (const p of passes) {
      list = (await Z.readBarcodes(img, { ...BASE, ...p })).filter(r => r.isValid && r.text);
      if (list.length) break;
    }
    postMessage({ id, list: list.map(slim) });
  } catch (err) {
    postMessage({ id, list: [], fail: String(err && err.message || err) });
  }
};
