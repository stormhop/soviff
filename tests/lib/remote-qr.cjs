const assert = require("node:assert/strict");
const qr = require("jsqr");

module.exports = async function decode(group) {
  const image = group.locator("img");
  const pixels = await image.evaluate(async (img) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return {
      data: Array.from(
        ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      ),
      width: canvas.width,
      height: canvas.height,
    };
  });
  const decoded = qr(
    new Uint8ClampedArray(pixels.data),
    pixels.width,
    pixels.height,
  );
  assert(decoded);
  const link = new URL(decoded.data);
  assert(link.hash.length >= 27);
  return link;
};
