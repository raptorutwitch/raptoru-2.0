/* global URL, TextEncoder */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PALETTE,
  cleanPalette,
  cooldownText,
  hexHsl,
  hslHex,
} from '../extension/shared/dragon.js';
import { parseKit } from '../extension/shared/dragon-preview.js';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const text = (p) => readFileSync(at(p), 'utf8').replace(/\r\n/g, '\n');

describe('dragon (extension)', () => {
  it('the preview engine is Studio’s, unchanged (copy the files again after changing them in Studio)', () => {
    for (const f of ['model.js', 'render.js'])
      expect(text(`../extension/shared/dragon/${f}`), f).toBe(
        text(`../../studio/server/dragon-player/${f}`),
      );
  });

  it('colour sliders: hue, saturation, lightness ↔ hex', () => {
    expect(hslHex(0, 100, 50)).toBe('#ff0000');
    expect(hslHex(120, 100, 50)).toBe('#00ff00');
    expect(hslHex(0, 0, 100)).toBe('#ffffff');
    expect(hexHsl('#ff0000')).toEqual([0, 100, 50]);
    expect(hexHsl('#ffffff')).toEqual([0, 0, 100]);
    for (const c of ['#7dede3', '#db93ff', '#123456']) {
      const back = hslHex(...hexHsl(c));
      for (const i of [1, 3, 5])
        expect(
          Math.abs(
            parseInt(back.slice(i, i + 2), 16) -
              parseInt(c.slice(i, i + 2), 16),
          ),
        ).toBeLessThanOrEqual(4);
    }
  });

  it('the shared cooldown reads as minutes and seconds; a palette from the server falls back field by field', () => {
    expect(cooldownText(299_001)).toBe('5:00');
    expect(cooldownText(61_000)).toBe('1:01');
    expect(cooldownText(900)).toBe('0:01');
    expect(cleanPalette(null)).toEqual(DEFAULT_PALETTE);
    expect(
      cleanPalette({
        color1: '#112233',
        line: 'red',
        mode: 'solid',
        frameMode: 'x',
      }),
    ).toEqual({
      ...DEFAULT_PALETTE,
      color1: '#112233',
      mode: 'solid',
    });
  });

  it('reads a kit: header, then each part at its place', () => {
    const header = new TextEncoder().encode(
      JSON.stringify({
        meta: { files: { fb: {} } },
        parts: [
          { name: 'fb', bytes: 2 },
          { name: 'un', bytes: 3 },
        ],
      }),
    );
    const buf = new Uint8Array(4 + header.length + 5);
    new DataView(buf.buffer).setUint32(0, header.length, true);
    buf.set(header, 4);
    buf.set([1, 2, 3, 4, 5], 4 + header.length);
    const kit = parseKit(buf.buffer);
    expect([...kit.arrays.fb]).toEqual([1, 2]);
    expect([...kit.arrays.un]).toEqual([3, 4, 5]);
    expect(kit.meta.files.fb).toEqual({});
  });
});
