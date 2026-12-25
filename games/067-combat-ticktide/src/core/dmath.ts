/**
 * 決定論の数学（2026-12-25、067 で見つけた）: Node 22 と Chromium の V8 は Math.sin・cos・atan2・exp・log・pow の答えが
 * 最後の桁（1 ULP）で食い違う。位置・向きにそれを使うと、同じシード・同じ操作でもブラウザとヘッドレスで結果がずれる。
 * ここでは四則と sqrt（IEEE で丸めが決まっている）だけで作るので、どの JS エンジンでも同じ数になる。
 * 精度は 1e-9 程度（ゲームには十分）。core とボットはこれだけを使う（描画は Math のままでよい）。
 */
const PI = 3.141592653589793;
const HALF = 1.5707963267948966;
const TAU = 6.283185307179586;
const LN2 = 0.6931471805599453;

export function dsin(x: number): number {
  let r = x - Math.round(x / TAU) * TAU; // [-π, π]
  if (r > HALF) r = PI - r;
  else if (r < -HALF) r = -PI - r;
  const r2 = r * r;
  // テイラー展開 x^15 まで（|r| ≤ π/2 で誤差 < 1e-9）
  return r * (1 - (r2 / 6) * (1 - (r2 / 20) * (1 - (r2 / 42) * (1 - (r2 / 72) * (1 - (r2 / 110) * (1 - (r2 / 156) * (1 - r2 / 210)))))));
}

export function dcos(x: number): number {
  return dsin(x + HALF);
}

function datanSmall(t: number): number {
  // |t| ≤ tan(π/8) ≈ 0.4142
  const t2 = t * t;
  let s = 0;
  let p = t;
  for (let k = 0; k < 13; k++) {
    s += (k % 2 === 0 ? p : -p) / (2 * k + 1);
    p *= t2;
  }
  return s;
}

export function datan(t: number): number {
  if (t < 0) return -datan(-t);
  if (t > 1) return HALF - datan(1 / t);
  if (t > 0.41421356237309503) return PI / 4 + datanSmall((t - 1) / (t + 1));
  return datanSmall(t);
}

export function datan2(y: number, x: number): number {
  if (x > 0) return datan(y / x);
  if (x < 0) return y >= 0 ? datan(y / x) + PI : datan(y / x) - PI;
  if (y > 0) return HALF;
  if (y < 0) return -HALF;
  return 0;
}

export function dlog(a: number): number {
  if (!(a > 0)) return NaN;
  let e = 0;
  let m = a;
  while (m >= 2) {
    m /= 2;
    e++;
  }
  while (m < 1) {
    m *= 2;
    e--;
  }
  const z = (m - 1) / (m + 1); // ≤ 1/3
  const z2 = z * z;
  let s = 0;
  let p = z;
  for (let k = 0; k < 12; k++) {
    s += p / (2 * k + 1);
    p *= z2;
  }
  return 2 * s + e * LN2;
}

export function dexp(x: number): number {
  const k = Math.round(x / LN2);
  const r = x - k * LN2;
  let s = 1;
  let term = 1;
  for (let i = 1; i < 16; i++) {
    term = (term * r) / i;
    s += term;
  }
  if (k > 0) for (let i = 0; i < k; i++) s *= 2;
  else for (let i = 0; i < -k; i++) s /= 2;
  return s;
}

export function dpow(a: number, b: number): number {
  if (b === 0) return 1;
  if (a === 0) return 0;
  // 整数の小さな冪はかけ算で
  if (Number.isInteger(b) && Math.abs(b) <= 64) {
    let s = 1;
    for (let i = 0; i < Math.abs(b); i++) s *= a;
    return b < 0 ? 1 / s : s;
  }
  return dexp(b * dlog(a));
}

export function dhypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}
