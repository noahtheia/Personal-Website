import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fitOLS } from "./regression.ts";

const close = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

describe("fitOLS", () => {
  it("recovers an exact line", () => {
    const xs = [0, 1, 2, 3, 4, 5];
    const fit = fitOLS(
      xs.map((x) => [1, x]),
      xs.map((x) => 2 + 3 * x),
    )!;
    close(fit.beta[0], 2);
    close(fit.beta[1], 3);
    close(fit.r2, 1);
    assert.equal(fit.n, 6);
  });

  it("counts correlated neighbours: a Newey-West t is smaller than White's when errors persist", () => {
    // A regressor and errors that both move in slow blocks, so neighbouring months repeat each other.
    const n = 240;
    const x = Array.from({ length: n }, (_, i) => (Math.floor(i / 24) % 2 ? 1 : 0));
    const e = Array.from({ length: n }, (_, i) => (Math.floor(i / 12) % 3) - 1);
    const y = x.map((v, i) => 0.3 * v + e[i]);
    const X = x.map((v) => [1, v]);
    const white = fitOLS(X, y, 0)!;
    const nw = fitOLS(X, y, 24)!;
    close(white.beta[1], nw.beta[1]);
    assert.ok(Math.abs(nw.t[1]) < Math.abs(white.t[1]), `${nw.t[1]} should be smaller than ${white.t[1]}`);
  });

  it("returns null when the regressors are collinear or too few rows", () => {
    assert.equal(
      fitOLS(
        [
          [1, 2, 4],
          [1, 3, 6],
          [1, 4, 8],
          [1, 5, 10],
        ],
        [1, 2, 3, 4],
      ),
      null,
    );
    assert.equal(fitOLS([[1, 1]], [1]), null);
  });
});
