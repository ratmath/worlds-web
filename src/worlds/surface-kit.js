// Indexed, two-sided surfaces. Attribute u is a colour coordinate or a
// negative material number. v is a contour coordinate.
export const tau = 2 * Math.PI;
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = a => Math.hypot(...a);
export const unit = a => mul(a, 1 / Math.max(1e-12, length(a)));

export class Surface {
  vertices = [];
  indices = [];
  vertex(p, n, u, v = 0) {
    this.vertices.push(...p, u, ...n, v);
    return this.vertices.length / 8 - 1;
  }
  quad(a, b, c, d) { this.indices.push(a, b, c, a, c, d); }
  grid(rows, cols, sample) {
    const offset = this.vertices.length / 8;
    for (let i = 0; i <= rows; ++i) {
      for (let j = 0; j <= cols; ++j) {
        sample(i / rows, j / cols);
        const k = offset + i * (cols + 1) + j;
        if (i && j) { this.quad(k - cols - 2, k - 1, k, k - cols - 1); }
      }
    }
  }
  ball(p, r, ink = -1) {
    this.grid(10, 16, (s, t) => {
      const h = Math.PI * s, a = tau * t;
      const n = [Math.sin(h) * Math.sin(a), Math.cos(h), Math.sin(h) * Math.cos(a)];
      this.vertex(add(p, mul(n, r)), n, ink);
    });
  }
  // A tube parallel-transported along a curve, with a stable initial frame.
  thread(path, r, ink) {
    if (path.length < 2) { return; }
    let a = [0, 1, 0];
    for (let i = 0; i < path.length; i++) {
      let tangent = unit(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(0, i - 1)]));
      if (i && length(tangent) < 0.5) { tangent = unit(sub(path[i], path[i - 1])); }
      if (Math.abs(dot(a, tangent)) > 0.99) { a = Math.abs(tangent[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1]; }
      const b = unit(cross(tangent, a));
      a = cross(b, tangent);
      for (let j = 0; j <= 8; j++) {
        const t = tau * j / 8;
        const n = add(mul(a, Math.cos(t)), mul(b, Math.sin(t)));
        const k = this.vertex(add(path[i], mul(n, r)), n, ink);
        if (i && j) { this.quad(k - 10, k - 9, k, k - 1); }
      }
    }
  }
  finish() { return { vertices: new Float32Array(this.vertices), indices: new Uint32Array(this.indices) }; }
}
