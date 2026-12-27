const MULT = 0x5DEECE66Dn;
const ADD = 0xBn;
const MASK = (1n << 48n) - 1n;

export class JavaRandom {
  private seed: bigint;

  constructor(seed: bigint | number) {
    this.seed = (BigInt(seed) ^ MULT) & MASK;
  }

  static fromEntropy(): JavaRandom {
    const n = BigInt(Date.now()) * 1000003n ^ BigInt(Math.floor(Math.random() * 1e9));
    return new JavaRandom(n ^ 0x2545F4914F6CDD1Dn);
  }

  private next(bits: number): number {
    this.seed = (this.seed * MULT + ADD) & MASK;
    const v = Number(this.seed >> BigInt(48 - bits));
    return v | 0;
  }

  nextFloat(): number {
    return (this.next(24) >>> 0) / (1 << 24);
  }

  nextInt(): number {
    return this.next(32);
  }

  nextIntBound(bound: number): number {
    if (bound <= 0) throw new Error('bound must be positive');
    if ((bound & -bound) === bound) {
      return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    }
    while (true) {
      const bits = this.next(31);
      const val = bits % bound;
      if (((bits - val + (bound - 1)) | 0) >= 0) {
        return val;
      }
    }
  }
}
