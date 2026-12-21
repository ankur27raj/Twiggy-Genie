import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Request, Response } from "express";
import { createRateLimiter } from "../src/middleware/rateLimit.js";

function mockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return { res, headers, getStatus: () => statusCode, getBody: () => body };
}

describe("rate limiter", () => {
  it("allows up to max requests per key and returns 429 with Retry-After after", () => {
    const limiter = createRateLimiter({
      name: "test",
      windowMs: 60_000,
      max: 2,
      keyFn: (req) => String(req.headers["x-client"] ?? "anon"),
    });

    const reqA = { headers: { "x-client": "A" }, ip: "1.1.1.1" } as unknown as Request;
    const reqB = { headers: { "x-client": "B" }, ip: "2.2.2.2" } as unknown as Request;

    let nextCount = 0;
    const r1 = mockRes();
    limiter(reqA, r1.res, () => { nextCount += 1; });
    assert.equal(nextCount, 1);
    assert.equal(r1.headers["RateLimit-Remaining"], "1");

    const r2 = mockRes();
    limiter(reqA, r2.res, () => { nextCount += 1; });
    assert.equal(nextCount, 2);
    assert.equal(r2.headers["RateLimit-Remaining"], "0");

    // 3rd request for client A is blocked with 429
    const r3 = mockRes();
    limiter(reqA, r3.res, () => { nextCount += 1; });
    assert.equal(nextCount, 2);
    assert.equal(r3.getStatus(), 429);
    assert.ok(Number(r3.headers["Retry-After"]) >= 1);
    assert.equal(
      (r3.getBody() as { error: { code: string } }).error.code,
      "RATE_LIMITED"
    );

    // Client B has an independent bucket
    const rB = mockRes();
    limiter(reqB, rB.res, () => { nextCount += 1; });
    assert.equal(nextCount, 3);
  });
});
