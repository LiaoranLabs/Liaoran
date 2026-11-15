const assert = require("node:assert/strict");
const test = require("node:test");
const { decodeJwtObject, accessTokenExpiresAt } = require("./jwt.ts");

function encode(value) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

test("JWT identity decoding preserves Chinese and emoji display names", () => {
  const name = "张三 Alice 👩🏻‍💻 🌱";
  assert.equal(decodeJwtObject(encode({ sub: "person-1", name })).name, name);
  assert.equal(accessTokenExpiresAt(`header.${encode({ exp: 123, name })}.signature`), 123000);
});

test("malformed UTF-8 and invalid JSON token segments are rejected", () => {
  assert.equal(decodeJwtObject(Buffer.from([0xff]).toString("base64url")), null);
  assert.equal(decodeJwtObject(encode(["not-an-object"])), null);
});
