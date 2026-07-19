'use strict';
// Shared image-optimization helper. Real uploaded photos (phone cameras, or a
// CD's raw export) run several MB at 4000px+, which is wasted for how
// headshots are shown here (never more than ~1200px on the long edge) and
// was the cause of slow uploads / slow card refreshes. Used by both the
// live upload route (src/casting.js) and bulk import (scripts/import-media.js
// and scripts/optimize-headshots.js) so every path gets the same treatment,
// not just the browser's own client-side canvas compression.
const sharp = require('sharp');

async function optimizeImage(buf, { maxDim = 900, quality = 82 } = {}) {
  return sharp(buf)
    .rotate() // respect EXIF orientation before resizing (sharp strips EXIF on output)
    .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }) // photos don't need alpha; avoids black-on-transparent when a PNG is re-encoded
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
}

module.exports = { optimizeImage };
