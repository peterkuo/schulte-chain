// Original minimal 3x3 Schulte grid icon. Pure Node zlib PNG generator (zero external assets).
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function number(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([number(data.length), input, number(crc32(input))]);
}

function inRoundedRect(x, y, rx, ry, w, h, r) {
  const cx = Math.max(rx + r, Math.min(x, rx + w - r));
  const cy = Math.max(ry + r, Math.min(y, ry + h - r));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

mkdirSync('icons', { recursive: true });
const bg = 0x345747;       // deep pine
const tileMain = 0xf5f3ec; // warm rice paper (highlighted cell 1)
const tileSub = 0x6f8e7e;  // muted sage (remaining cells)
const tileDot = 0x345747;  // crisp dot inside tile 1 for instant focus cue

for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  const pad = n * 0.16;
  const gap = n * 0.045;
  const cell = (n - pad * 2 - gap * 2) / 3;
  const radius = cell * 0.2;

  for (let y = 0; y < n; y++) {
    const rowOff = y * (n * 3 + 1) + 1;
    for (let x = 0; x < n; x++) {
      let color = bg;
      const px = x + 0.5;
      const py = y + 0.5;
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const rx = pad + c * (cell + gap);
          const ry = pad + r * (cell + gap);
          if (inRoundedRect(px, py, rx, ry, cell, cell, radius)) {
            if (r === 0 && c === 0) {
              const dcx = px - (rx + cell / 2);
              const dcy = py - (ry + cell / 2);
              color = (dcx * dcx + dcy * dcy <= (cell * 0.16) ** 2) ? tileDot : tileMain;
            } else if ((r === 1 && c === 2) || (r === 2 && c === 1)) {
              color = 0xc5d2c9;
            } else {
              color = tileSub;
            }
          }
        }
      }
      data.writeUIntBE(color, rowOff + x * 3, 3);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([number(n), number(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
