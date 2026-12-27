// node --experimental-sqlite limit-test.mjs  (no network, no key)
import { DatabaseSync } from "node:sqlite"; import { readFileSync, writeFileSync, rmSync } from "node:fs"; import assert from "node:assert/strict";
writeFileSync("./_a.mjs", readFileSync("functions/api/advise.js")); const m = await import("./_a.mjs"); rmSync("./_a.mjs");
const mk = () => { const d = new DatabaseSync(":memory:"); d.exec(readFileSync("schema.sql", "utf8")); return { d, prepare: (q) => ({ bind: (...a) => ({ first: async () => d.prepare(q).get(...a), run: async () => d.prepare(q).run(...a) }) }) }; };
let db = mk(), T = new Date("2027-01-01T10:00:00Z");
for (let i = 0; i < 5; i++) assert.equal(await m.allow(db, "1.1.1.1", T), "ok");
assert.equal(await m.allow(db, "1.1.1.1", T), "visitor"); assert.equal(await m.allow(db, "2.2.2.2", T), "ok");
assert.equal(await m.allow(db, "1.1.1.1", new Date("2027-01-01T11:00:00Z")), "ok");
for (let i = 0; i < 33; i++) assert.equal(await m.allow(db, "9.9.9." + i, T), "ok");
assert.equal(await m.allow(db, "8.8.8.8", T), "day");
assert.equal(await m.allow(db, "8.8.8.8", new Date("2027-01-02T00:00:00Z")), "ok"); assert.equal(db.d.prepare("select count(*) c from hits").get().c, 2);
let calls = 0; globalThis.fetch = async () => { calls++; return new Response("data: x\n\n"); };
const ok = { ageBand: "40s", lifeStage: "Parent", situation: "s", dilemma: "d", domains: ["Career"] };
const post = (b, env = { ANTHROPIC_API_KEY: "x", LIMITS: mk() }) => m.onRequestPost({ request: new Request("http://a/", { method: "POST", body: typeof b === "string" ? b : JSON.stringify(b) }), env });
assert.equal((await post(ok)).status, 200); assert.equal(calls, 1);
assert.equal((await post({ ...ok, situation: "s".repeat(2001) })).status, 400); assert.equal((await post({ ...ok, dilemma: { a: 1 } })).status, 400);
assert.equal((await post("x".repeat(12001))).status, 413); assert.equal((await post("null")).status, 400); assert.equal((await post({ ...ok, domains: Array(9).fill("a") })).status, 400);
console.error = () => {}; assert.equal((await post(ok, { ANTHROPIC_API_KEY: "x" })).status, 503); assert.equal(calls, 1);
console.log("all ok");
