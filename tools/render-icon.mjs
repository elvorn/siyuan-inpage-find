import fs from "node:fs";
import zlib from "node:zlib";

// Minimal pure-Node PNG generator for a crisp 160x160 Linear-style magnifying-glass icon
const W = 160;
const H = 160;
const raw = Buffer.alloc((W * 4 + 1) * H);

function setPx(x, y, r, g, b, a = 255) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const idx = y * (W * 4 + 1) + 1 + x * 4;
    const alpha = a / 255;
    const inv = 1 - alpha;
    raw[idx] = Math.round(r * alpha + raw[idx] * inv);
    raw[idx + 1] = Math.round(g * alpha + raw[idx + 1] * inv);
    raw[idx + 2] = Math.round(b * alpha + raw[idx + 2] * inv);
    raw[idx + 3] = Math.min(255, Math.round(a + raw[idx + 3] * inv));
}

// Rounded square Linear dark background (#16171b) with subtle indigo border (#5e6ad2)
const radius = 34;
for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    for (let x = 0; x < W; x++) {
        const dx = Math.max(radius - x, 0, x - (W - 1 - radius));
        const dy = Math.max(radius - y, 0, y - (H - 1 - radius));
        const dist = Math.hypot(dx, dy);
        if (dist <= radius) {
            const border = dist > radius - 3;
            const grad = (x + y) / (W + H);
            const r = border ? 94 : Math.round(20 + grad * 12);
            const g = border ? 106 : Math.round(22 + grad * 14);
            const b = border ? 210 : Math.round(29 + grad * 22);
            const aa = dist > radius - 1 ? Math.round((radius - dist) * 255) : 255;
            setPx(x, y, r, g, b, aa);
        }
    }
}

// Draw crisp search lens ring + handle
const cx = 70, cy = 70, rOut = 32, rIn = 23;
for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= rOut + 1 && d >= rIn - 1) {
            const aOut = Math.max(0, Math.min(1, rOut + 0.5 - d));
            const aIn = Math.max(0, Math.min(1, d - (rIn - 0.5)));
            const a = Math.round(Math.min(aOut, aIn) * 255);
            if (a > 0) setPx(x, y, 238, 240, 244, a);
        }
        // Subtle indigo highlight pill inside lens
        if (x >= cx - 12 && x <= cx + 12 && y >= cy - 4 && y <= cy + 4) {
            setPx(x, y, 110, 122, 226, 235);
        }
        // Handle from (92, 92) to (120, 120)
        const t = ((x - 92) + (y - 92)) / 2;
        if (t >= 0 && t <= 28) {
            const perp = Math.abs((x - 92) - (y - 92)) / Math.SQRT2;
            if (perp <= 5.5) {
                const a = Math.round(Math.max(0, Math.min(1, 5.5 - perp)) * 255);
                setPx(x, y, 238, 240, 244, a);
            }
        }
    }
}

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c ^= buf[i];
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
]);

fs.writeFileSync("icon.png", png);
console.log("Generated icon.png:", png.length, "bytes");
