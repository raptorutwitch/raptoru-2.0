import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain JS module of the lab page
import * as prep from '../dragon-lab/prep.js';

// Dragon Visual Lab (docs/DRAGON_OVERLAY.md § 7): the two-source transparency is exact — OBS stacking "back source,
// real webcam / background, front source" equals the flattened dragon made transparent once — and the maps.

const rnd = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

describe('single-object transparency across two sources', () => {
  it('equals the flattened dragon at every opacity, edges included', () => {
    const r = rnd(42);
    for (let n = 0; n < 2000; n++) {
      const alpha = [1, 0.75, 0.5, 0.25][n % 4]!;
      const px = {
        cf: r(),
        sf: n % 5 === 0 ? 1 : r(),
        tf: alpha * (0.3 + 0.7 * r()),
        cb: r(),
        sb: r(),
        tb: alpha * (0.3 + 0.7 * r()),
      };
      const bg = r();
      const { back, front } = prep.sources(px);
      expect(prep.obsStack(bg, back, front)).toBeCloseTo(
        prep.objectOver(bg, px),
        9,
      );
    }
  });

  it('keeps what the head hides hidden at any opacity, and leaves no seam at 100 %', () => {
    for (const t of [1, 0.75, 0.5, 0.25]) {
      const hidden = (cb: number) => {
        const { back, front } = prep.sources({
          cf: 0.3,
          sf: 1,
          tf: t,
          cb,
          sb: 1,
          tb: t,
        });
        return prep.obsStack(0.5, back, front);
      };
      expect(hidden(0)).toBeCloseTo(hidden(1), 12);
    }
    // An anti-aliased head edge (coverage 0.5) over the body at 100 %: fully covered, like plain "over".
    const { back, front } = prep.sources({
      cf: 0.2,
      sf: 0.5,
      tf: 1,
      cb: 0.8,
      sb: 1,
      tb: 1,
    });
    expect(front.a + (1 - front.a) * back.a).toBeCloseTo(1, 12);
  });

  it('naive stacking shows the defects the correction removes', () => {
    // Under the head at 50 %: the body (and its line) shows through, and the overlap is denser than 50 %.
    const naive = (cb: number) => {
      const { back, front } = prep.sources(
        { cf: 0.3, sf: 1, tf: 0.5, cb, sb: 1, tb: 0.5 },
        true,
      );
      return {
        v: prep.obsStack(0.5, back, front),
        a: front.a + (1 - front.a) * back.a,
      };
    };
    expect(naive(0).v).not.toBeCloseTo(naive(1).v, 3);
    expect(naive(0).a).toBeCloseTo(0.75, 12);
  });
});

describe('halo split between the two sources', () => {
  it('over the webcam, the chin halo ignores the body hidden behind it; elsewhere one halo, never doubled', () => {
    const r = rnd(7);
    for (let n = 0; n < 2000; n++) {
      const hf = r(),
        hb = r(),
        cf = r() * 0.3,
        bg = r();
      // Inside the webcam: whatever the hidden body does, the head's halo is the same.
      const a = prep.halos({ hf, hb, cf, cb: 0, cam: 1 }).front;
      const b = prep.halos({ hf, hb: r(), cf, cb: r(), cam: 1 }).front;
      expect(a).toBeCloseTo(b, 12);
      // Outside: back then front stacked = the halo of the whole dragon (max of both), outside both silhouettes.
      const cb = r() * 0.3;
      const { front, back } = prep.halos({ hf, hb, cf, cb, cam: 0 });
      const stacked = front + (1 - front) * back;
      expect(stacked).toBeCloseTo(Math.max(hf, hb) * (1 - cf) * (1 - cb), 9);
      void bg;
    }
  });
});

describe('maps', () => {
  it('distance: chamfer distance to the nearest seed, with its owner', () => {
    const w = 9;
    const h = 1;
    const seed = new Uint8Array(w);
    seed[0] = 1;
    seed[8] = 1;
    const owner = new Uint8Array(w);
    owner[8] = 1;
    const { d, owner: o } = prep.distance(seed, w, h, owner);
    expect(Array.from(d)).toEqual([0, 1, 2, 3, 4, 3, 2, 1, 0]);
    expect(Array.from(o)).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1]);
  });

  it('blur keeps the mass; half averages 2×2', () => {
    const src = new Float32Array(64);
    src[27] = 1;
    const b = prep.blur(src, 8, 8, 1, 2);
    expect(b.reduce((s: number, v: number) => s + v, 0)).toBeCloseTo(1, 5);
    const hf = prep.half(Float32Array.from([1, 0, 0, 0, 1, 1, 1, 1]), 4, 2);
    expect(Array.from(hf.map)).toEqual([0.75, 0.5]);
  });

  it('union maps: the halo goes to the nearest source, with a soft hand-over (never a line)', () => {
    const w = 128;
    const h = 2;
    const f = new Float32Array(w * h);
    const b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      f[y * w] = f[y * w + 1] = 1;
      b[y * w + w - 2] = b[y * w + w - 1] = 1;
    }
    const u = prep.unionMaps(f, b, w, h).data;
    // The front's share along the half-resolution row (64 px): all near the head, none near the body, gradual between.
    const share = Array.from({ length: 64 }, (_, x) => u[x * 4 + 1]!);
    expect(share[0]).toBeGreaterThan(240);
    expect(share[63]).toBeLessThan(15);
    for (let x = 1; x < 64; x++)
      expect(share[x]!).toBeLessThanOrEqual(share[x - 1]! + 1);
    // No jump: the hand-over spreads over several pixels.
    const steps = share.slice(1).map((v, x) => Math.abs(v - share[x]!));
    expect(Math.max(...steps)).toBeLessThan(60);
  });
});

describe('look per animation (rotation)', () => {
  const H3 = {
    opacity: 1,
    fillAlpha: 1,
    lineAlpha: 1,
    camHalo: 1,
    haloRadius: 17,
    halo: 0.55,
    wisps: 0.45,
    eyeGlow: 0.45,
    inner: 0.5,
    rim: 0.18,
  };
  const axes = { ghost: 0.6, line: 0.8, glow: 0.5 };
  // The same look with the doses the evolution adds written out (absent = 0 in the shader).
  const IDLE = { fresnel: 0, lineWhite: 0, lumLine: 0, lineGlow: 0, ...H3 };
  it('is exactly the Idle look on the first and last frames (the raccords), whatever the ramps', () => {
    for (const n of [2, 3, 24, 62])
      for (const [i, o] of [
        [0, 0],
        [1, 1],
        [12, 8],
        [40, 40],
      ])
        for (const j of [0, n - 1]) {
          const w = prep.lookWeight(j, n, i, o);
          expect(w).toBe(0);
          expect(prep.mixLook(H3, prep.spectralLook(H3, axes), w)).toEqual(
            IDLE,
          );
        }
  });
  it('rises over the ramp, holds, falls back, and never leaves 0…1', () => {
    const n = 62;
    const w = Array.from({ length: n }, (_, j) =>
      prep.lookWeight(j, n, 16, 12),
    );
    for (let j = 1; j <= 16; j++)
      expect(w[j]!).toBeGreaterThanOrEqual(w[j - 1]!);
    for (let j = 17; j <= n - 1 - 12; j++) expect(w[j]).toBe(1);
    for (let j = n - 12; j < n; j++)
      expect(w[j]!).toBeLessThanOrEqual(w[j - 1]!);
    expect(Math.min(...w)).toBe(0);
    expect(Math.max(...w)).toBe(1);
  });
  it('goes toward more transparency, a brighter line and more glow; zero axes change nothing', () => {
    const s = prep.spectralLook(H3, axes);
    expect(s.opacity).toBeLessThan(1);
    expect(s.fillAlpha).toBeLessThan(1);
    expect(s.lineWhite).toBeGreaterThan(0);
    expect(s.lineGlow).toBeGreaterThan(0);
    expect(s.halo).toBeGreaterThan(H3.halo);
    expect(s.haloRadius).toBeGreaterThan(H3.haloRadius);
    expect(s.wisps).toBe(H3.wisps);
    expect(
      prep.mixLook(
        H3,
        prep.spectralLook(H3, { ghost: 0, line: 0, glow: 0 }),
        1,
      ),
    ).toEqual(IDLE);
    const half = prep.mixLook(H3, s, 0.5);
    expect(half.opacity).toBeCloseTo((1 + s.opacity) / 2, 12);
  });
});

describe('eyes exported without depth', () => {
  // 4 pixels: the eye covers the first two.
  const eye = Uint8Array.from([255, 200, 0, 0]);
  const m = (...v: number[]) => Uint8Array.from(v);
  it('go with the line around them, else with the fill under them, front on a tie', () => {
    expect(prep.eyeSide(eye, m(0, 0, 255, 0), m(255, 255, 0, 0))).toBe(
      'arriere',
    );
    expect(prep.eyeSide(eye, m(255, 0, 0, 0), m(0, 0, 255, 255))).toBe('avant');
    // Same line on both sides (one drawing exported twice): the fill decides.
    const line = m(255, 0, 0, 0);
    expect(
      prep.eyeSide(eye, line, line, m(0, 0, 0, 0), m(255, 255, 0, 0)),
    ).toBe('arriere');
    expect(prep.eyeSide(eye, line, line, m(255, 255, 0, 0), undefined)).toBe(
      'avant',
    );
    expect(prep.eyeSide(eye, undefined, undefined)).toBe('avant');
  });
});

describe('along the body (§ 7.7)', () => {
  it('geodesic: follows the drawing around a wall, and jumps a gap only at its cost', () => {
    // A 9×5 grid: a U-shaped drawing (cost 1) around a wall (cost 50) — the path goes around, not through.
    const w = 9;
    const h = 5;
    const cost = new Float32Array(w * h).fill(50);
    for (let x = 0; x < w; x++) cost[x] = 1; // top row
    for (let y = 0; y < h; y++) cost[y * w] = cost[y * w + w - 1] = 1; // both sides
    const d = prep.geodesic(cost, w, h, (h - 1) * w); // from the bottom-left
    expect(d[(h - 1) * w]).toBe(0);
    expect(d[0]).toBeCloseTo(4, 5); // up the left side
    // Then along the top (cutting the corner diagonally: √2 instead of 2).
    expect(d[w - 1]).toBeCloseTo(3 + Math.SQRT2 + 7, 5);
    expect(d[(h - 1) * w + w - 1]).toBeCloseTo(12 + 2 * Math.SQRT2, 5); // and down: around the wall, never through it
    // Out of the grid: nothing reached.
    expect(prep.geodesic(cost, w, h, -1)[0]).toBe(Infinity);
  });

  it('placement: the anchor stays put when scaling; place and unplace are inverse', () => {
    const pl = prep.placement({ scale: 0.7, x: 0, y: 0, ax: 967, ay: 609 });
    expect(967 * pl.k + pl.tx).toBeCloseTo(967, 9);
    expect(609 * pl.k + pl.ty).toBeCloseTo(609, 9);
    const moved = prep.placement({
      scale: 1.2,
      x: 30,
      y: -10,
      ax: 100,
      ay: 50,
    });
    expect(100 * moved.k + moved.tx).toBeCloseTo(130, 9);
    expect(50 * moved.k + moved.ty).toBeCloseTo(40, 9);
    const cam = [456, 321, 1022, 575];
    const back = prep.unplaceRect(prep.placeRect(cam, moved), moved);
    cam.forEach((v, i) => expect(back[i]).toBeCloseTo(v, 9));
    // Identity: nothing moves.
    expect(prep.placeRect(cam, prep.placement({}))).toEqual(cam);
  });

  it('coherence: the drawn-for webcam changes nothing; a smaller one reveals, a larger one hides', () => {
    // A 10×10 grid of 10 px, back coverage on its middle 4×4.
    const back = new Uint8Array(100);
    for (let y = 3; y < 7; y++)
      for (let x = 3; x < 7; x++) back[y * 10 + x] = 255;
    const drawnFor = [30, 30, 40, 40];
    expect(
      prep.coherence(back, 10, 10, 10, [0, 0], drawnFor, drawnFor),
    ).toEqual({ revealed: 0, hidden: 0 });
    const smaller = prep.coherence(
      back,
      10,
      10,
      10,
      [0, 0],
      drawnFor,
      [30, 30, 20, 40],
    );
    expect(smaller).toEqual({ revealed: 8 * 100, hidden: 0 });
    // A larger webcam over a drawing that went outside the drawn-for one: those parts get hidden.
    const wide = prep.coherence(
      back,
      10,
      10,
      10,
      [0, 0],
      [40, 40, 20, 20],
      [0, 0, 100, 100],
    );
    expect(wide).toEqual({ revealed: 0, hidden: 12 * 100 });
  });
});

describe('colour treatments (chroma.js)', () => {
  it('OKLab round trip; slots follow the main colour unless fixed; eyes are not a slot', async () => {
    // @ts-expect-error -- plain JS module of the lab page
    const ch = await import('../dragon-lab/chroma.js');
    for (const c of [
      [0.1, 0.6, 0.9],
      [1, 1, 1],
      [0.42, 0.89, 0.82],
    ]) {
      const back = ch.rgbOf(ch.oklab(c));
      c.forEach((v: number, i: number) => expect(back[i]).toBeCloseTo(v, 4));
    }
    const main = ch.hexRgb('#6fe3d2');
    expect(ch.slotRgb(null, main)).toBe(main);
    expect(ch.rgbHex(ch.slotRgb('#ff6a3d', main))).toBe('#ff6a3d');
    // A relative slot: same lightness and chroma for h only (up to the sRGB gamut clip), a different hue.
    const [L0, a0, b0] = ch.oklab(main);
    const [L1, a1, b1] = ch.oklab(ch.slotRgb({ h: 60 }, main));
    expect(L1).toBeCloseTo(L0, 1);
    expect(Math.hypot(a1, b1)).toBeCloseTo(Math.hypot(a0, b0), 1);
    expect(Math.abs(Math.atan2(b1, a1) - Math.atan2(b0, a0))).toBeGreaterThan(
      0.5,
    );
    // Every proposal packs to 5 Lab slots and one dose per shader parameter; changing the main colour moves them
    // all but the fixed palettes (C14).
    for (const t of ch.CHROMAS) {
      const pk = ch.packChroma(t, main);
      expect(pk.lab).toHaveLength(15);
      expect(pk.c).toHaveLength(ch.CP.length);
      expect(pk.lab.every(Number.isFinite)).toBe(true);
      const other = ch.packChroma(t, ch.hexRgb('#ff4d6d'));
      expect(other.lab.join() === pk.lab.join()).toBe(t.id === 'C14');
    }
    expect(
      Object.keys(ch.CHROMA_PARAMS).every((k) =>
        ['pc', 'ext', 'lab'].includes(ch.CHROMA_PARAMS[k].tier),
      ),
    ).toBe(true);
    expect(ch.bodyLength(800, 1250, 0)).toBe(800);
    expect(ch.bodyLength(800, 1250, 1)).toBe(1250);
    // Inside-the-body set (C15–C22): a uniform line (its halo takes the line colour in the shader), white whatever the
    // main colour, animated waves; the earlier proposals are all still there.
    const inner = ch.CHROMAS.filter((c: { set?: string }) => c.set === 'int');
    expect(inner.map((c: { id: string }) => c.id)).toEqual([
      'C15',
      'C16',
      'C17',
      'C18',
      'C19',
      'C20',
      'C21',
      'C22',
    ]);
    for (const t of inner) {
      expect(t.params.lineLock).toBe(1);
      expect(t.params.wave).toBeGreaterThan(0);
      expect(ch.chromaLive(t.params)).toBe(true);
      const line = (m: string) =>
        ch.packChroma(t, ch.hexRgb(m)).lab.slice(9, 12).join();
      expect(line('#7dede3')).toBe(line('#ff4d6d'));
      expect(ch.rgbHex(ch.packChroma(t, main).rgb[3])).toBe('#ffffff');
    }
    for (let i = 1; i <= 14; i++)
      expect(
        ch.CHROMAS.some(
          (c: { id: string }) => c.id === `C${String(i).padStart(2, '0')}`,
        ),
      ).toBe(true);
    expect(ch.chromaLive(ch.CHROMAS[0].params)).toBe(false);
    expect(
      ch.chromaLive(
        ch.CHROMAS.find((c: { id: string }) => c.id === 'C08').params,
      ),
    ).toBe(true);
  });
});
