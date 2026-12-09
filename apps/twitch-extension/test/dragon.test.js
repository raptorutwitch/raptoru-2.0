/* global URL, TextEncoder */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PALETTE,
  cleanPalette,
  cooldownText,
} from '../extension/shared/dragon.js';
import { hexHsv, hsvHex, wheelHs } from '../extension/shared/dragon-wheel.js';
import { parseKit, previewState } from '../extension/shared/dragon-preview.js';
import { frameState, placement } from '../extension/shared/dragon/model.js';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const text = (p) => readFileSync(at(p), 'utf8').replace(/\r\n/g, '\n');

describe('dragon (extension)', () => {
  it('the preview engine is Studio’s, unchanged (copy the files again after changing them in Studio)', () => {
    for (const f of ['model.js', 'render.js'])
      expect(text(`../extension/shared/dragon/${f}`), f).toBe(
        text(`../../studio/server/dragon-player/${f}`),
      );
  });

  it('colour wheel: hue, saturation, brightness ↔ hex', () => {
    expect(hsvHex(0, 100, 100)).toBe('#ff0000');
    expect(hsvHex(120, 100, 100)).toBe('#00ff00');
    expect(hsvHex(240, 100, 50)).toBe('#000080');
    expect(hsvHex(200, 0, 100)).toBe('#ffffff');
    expect(hexHsv('#ff0000')).toEqual([0, 100, 100]);
    expect(hexHsv('#ffffff')).toEqual([0, 0, 100]);
    expect(hexHsv('#000000')).toEqual([0, 0, 0]);
    for (const c of ['#7dede3', '#db93ff', '#123456', '#3bafff']) {
      const back = hsvHex(...hexHsv(c));
      for (const i of [1, 3, 5])
        expect(
          Math.abs(
            parseInt(back.slice(i, i + 2), 16) -
              parseInt(c.slice(i, i + 2), 16),
          ),
        ).toBeLessThanOrEqual(4);
    }
  });

  it('colour wheel: a point → hue clockwise from the right (as the CSS conic gradient), saturation by distance', () => {
    expect(wheelHs(0, 0, 50)).toEqual([0, 0]);
    expect(wheelHs(50, 0, 50)).toEqual([0, 100]);
    expect(wheelHs(0, 25, 50)).toEqual([90, 50]); // below the centre (y down)
    expect(wheelHs(-50, 0, 50)).toEqual([180, 100]);
    expect(wheelHs(0, -50, 50)).toEqual([270, 100]);
    expect(wheelHs(0, -80, 50)).toEqual([270, 100]); // beyond the edge: the edge
    expect(wheelHs(50, -0.001, 50)[0]).toBe(0); // never 360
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

  it('preview: Studio’s frame and pulse from the kit when present, its own values for an older kit', () => {
    const cam = [456, 321, 1022, 575];
    const pal = { ...DEFAULT_PALETTE };
    // An older kit (no style, no rel): the preview's own values and the linked placement.
    const old = previewState({ cam }, pal);
    expect(old.layout).toBeNull();
    expect(old.state.frame).toMatchObject({
      thickness: 3.2,
      intensity: 130,
      speed: 150,
    });
    expect(old.state.look.speed).toBe(100);
    // Studio's settings carried by the kit.
    const style = { thickness: 6, intensity: 200, frameSpeed: 315, speed: 300 };
    const now = previewState({ cam, style }, pal);
    expect(now.state.frame).toMatchObject({
      thickness: 6,
      intensity: 200,
      speed: 315,
    });
    expect(now.state.look.speed).toBe(300);
    expect(now.layout).toBeNull();
    // A damaged field falls back alone.
    expect(
      previewState({ cam, style: { ...style, thickness: 'x' } }, pal).state
        .frame.thickness,
    ).toBe(3.2);
    // Dissociated on stream: the same offsets and scale, in webcam units, around the stand-in webcam.
    const same = previewState(
      { cam, style, rel: { dx: 0, dy: 0, k: 1, ratio: 575 / 1022 } },
      pal,
    ).layout;
    const pl = placement(now.state.place, cam);
    expect(same.xf[0]).toBeCloseTo(pl.tx, 6);
    expect(same.xf[1]).toBeCloseTo(pl.ty, 6);
    expect(same.xf[2]).toBeCloseTo(pl.k, 6);
    expect(same.cam.map((v) => +v.toFixed(6))).toEqual(
      pl.cam.map((v) => +v.toFixed(6)),
    );
    const moved = previewState(
      { cam, rel: { dx: 20, dy: -10, k: 0.9, ratio: 0.5 } },
      pal,
    ).layout;
    expect(moved.xf[2]).toBeCloseTo(0.9 * 1.28, 6);
    expect(456 * moved.xf[2] + moved.xf[0]).toBeCloseTo(
      now.state.place.x + 20 * 1.28,
      6,
    );
    expect(moved.cam[3]).toBeCloseTo(moved.cam[2] * 0.5, 6);
    // The engine takes it as it comes (the stand-in webcam where the layout says).
    const meta = { cam, clips: { idle: [{ f: 0, b: 0, u: 0 }] } };
    const fs = { ...frameState(now.state, meta, 0, 'preview'), ...moved };
    expect(fs.cam).toEqual(moved.cam);
  });
});

describe('dragon (extension) — cooldown modes and presets', () => {
  it('the cooldown line follows the server’s mode (absent = global)', async () => {
    const { cooldownLine } = await import('../extension/shared/dragon.js');
    expect(cooldownLine(undefined, 61_000)).toBe(
      'Prochain changement dans 1:01 · pour tout le monde',
    );
    expect(cooldownLine('global', 1_000)).toContain('pour tout le monde');
    expect(cooldownLine('individual', 1_000)).toContain('pour toi');
    expect(cooldownLine('off', 60_000)).toBe('');
    expect(cooldownLine('global', 0)).toBe('');
  });

  it('a preset card shows its colours; new ids fit the Core’s format', async () => {
    const { presetLook, newPresetId } =
      await import('../extension/shared/dragon-presets.js');
    const look = presetLook({
      ...DEFAULT_PALETTE,
      mode: 'solid',
      color1: '#112233',
    });
    expect(look).toContain('linear-gradient(135deg,#112233,#112233)');
    expect(newPresetId(1_765_000_000_000, 0.5)).toMatch(
      /^[A-Za-z0-9_-]{6,40}$/,
    );
  });
});

describe('dragon (extension) — inside « Interactions »', () => {
  it('Interactions groups Dragon with Bonk: its Hub card leaves only while Interactions is offered', async () => {
    const { sessionModule } =
      await import('../extension/shared/module-registry.js');
    await import('../extension/modules/interactions/module.js');
    expect(sessionModule('interactions').groups).toEqual(['bonk', 'dragon']);
  });
});
