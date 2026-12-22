// Seeded generator: a failing run prints its seed, and SEED=<n> node --test repeats it.
export const SEED = Number(process.env.SEED ?? Date.now() % 1e9);

export function randomizer(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return { next, int, pick: (list) => list[int(list.length)], chance: (p) => next() < p };
}

/** Cut a string or a buffer into random pieces, often of length 1. */
export function pieces(r, whole) {
  const out = [];
  for (let at = 0; at < whole.length;) {
    const size = r.chance(0.5) ? 1 : 1 + r.int(20);
    out.push(whole.slice(at, at + size));
    at += size;
  }
  return out;
}
