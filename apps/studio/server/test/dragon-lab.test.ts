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
