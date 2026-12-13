import { describe, expect, it } from "vitest";
import { createLimiter } from "../src/server/ratelimit";

describe("rate limiter", () => {
  it("limits per IP inside the window and frees up after it", () => {
    const l = createLimiter(2, 100, 1000);
    expect(l.check("a", 0)).toBeNull();
    expect(l.check("a", 10)).toBeNull();
    expect(l.check("a", 20)).toMatch(/this hour/);
    expect(l.check("b", 20)).toBeNull();
    expect(l.check("a", 1015)).toBeNull();
  });

  it("limits globally across IPs", () => {
    const l = createLimiter(10, 3, 1000);
    expect(l.check("a", 0)).toBeNull();
    expect(l.check("b", 0)).toBeNull();
    expect(l.check("c", 0)).toBeNull();
    expect(l.check("d", 0)).toMatch(/busy/);
  });

  it("a refused request does not use up quota", () => {
    const l = createLimiter(1, 100, 1000);
    expect(l.check("a", 0)).toBeNull();
    for (let i = 0; i < 5; i++) expect(l.check("a", 10)).not.toBeNull();
    expect(l.check("a", 1001)).toBeNull();
  });
});
