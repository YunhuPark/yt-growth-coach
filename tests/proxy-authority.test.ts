import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";

const original = process.env.NEXT_PUBLIC_DEMO;
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_DEMO;
  else process.env.NEXT_PUBLIC_DEMO = original;
});
const local = "http://127.0.0.1:3000";
function call(origin: string, method = "GET", headers: Record<string, string> = {}, path = "/api/health") {
  delete process.env.NEXT_PUBLIC_DEMO;
  return proxy(new NextRequest(origin + path, { method, headers }));
}

it("rejects an external authority even when browser metadata calls it same-origin", () => {
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(call("http://rebind.example:3000", method, {
      host: "rebind.example:3000", origin: "http://rebind.example:3000", "sec-fetch-site": "same-origin",
    }).status, 403, method);
  }
});
it("does not trust an external Host just because Next URL is loopback", () => {
  for (const method of ["GET", "POST"]) {
    assert.equal(call(local, method, {host: "rebind.example:3000", origin: "http://rebind.example:3000"}).status, 403);
  }
});
it("does not trust a loopback Host when the request URL is external", () => {
  assert.equal(call("http://rebind.example:3000", "GET", {host: "localhost:3000"}).status, 403);
});
it("rejects nonlocal headerless reads and channel dashboard requests", () => {
  assert.equal(call("http://rebind.example:3000").status, 403);
  assert.equal(call("http://rebind.example:3000", "GET", {}, "/channel").status, 403);
});
it("keeps ordinary loopback API reads and own-origin writes available", () => {
  for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
    for (const method of ["GET", "POST"]) {
      assert.equal(call(`http://${host}`, method, {host, origin: `http://${host}`}).headers.get("x-middleware-next"), "1", host);
    }
  }
  assert.equal(call(local, "POST", {origin: "http://localhost:3000", host: "127.0.0.1:3000"}).headers.get("x-middleware-next"), "1");
  assert.equal(call(local).headers.get("x-middleware-next"), "1");
});
it("rejects misleading loopback suffixes, userinfo, alternate ports and malformed Host", () => {
  for (const host of ["localhost.evil.example:3000", "127.0.0.1.evil.example:3000", "localhost:3000@rebind.example", "localhost:3000/path", "localhost:3000,evil.example", "localhost:3001"]) {
    assert.equal(call(local, "GET", {host}).status, 403, host);
  }
});
it("does not authorize a nonlocal request through forwarded authority headers", () => {
  assert.equal(call("http://rebind.example:3000", "GET", {"x-forwarded-host": "localhost:3000", forwarded: "host=localhost:3000"}).status, 403);
});
it("keeps write origins restricted by scheme and port", () => {
  for (const origin of ["https://127.0.0.1:3000", "http://localhost:3001", "http://rebind.example:3000"]) {
    assert.equal(call(local, "POST", {origin}).status, 403, origin);
  }
});
it("keeps public demo refusal ahead of local authority checks", async () => {
  process.env.NEXT_PUBLIC_DEMO = "1";
  const response = proxy(new NextRequest("https://public-demo.example/api/health"));
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /공개 데모/);
});
it("supports Next's Docker wildcard URL only with a local Host on the same port", () => {
  for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
    for (const method of ["GET", "POST"]) {
      assert.equal(call("http://0.0.0.0:3000", method, {host, origin:`http://${host}`}).headers.get("x-middleware-next"), "1", host);
    }
  }
  const rejectedHeaders: Record<string, string>[] = [{}, {host:"rebind.example:3000"}, {host:"localhost:3001"}, {host:"0.0.0.0:3000"}];
  for (const headers of rejectedHeaders) {
    assert.equal(call("http://0.0.0.0:3000", "GET", headers).status,403,JSON.stringify(headers));
  }
  assert.equal(call("http://0.0.0.0:3000","POST",{host:"localhost:3000",origin:"http://rebind.example:3000"}).status,403);
});
