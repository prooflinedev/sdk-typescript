import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { ProoflineClient, SecretToken } from "../dist/index.js";

const accepted = [
  "plp_abc123",
  "revoked-token",
  "AZaz09-_.~!$&'()*+,;=:@/?#[]%",
];

const rejected = [
  ["", "empty"],
  [" ", "space"],
  ["plp_abc def", "inner space"],
  ["plp_abc\t", "tab"],
  ["plp_abc\n", "newline"],
  ["plp_abc\u0000", "NUL"],
  ["plp_abc\u007f", "DEL"],
  ["plp_abc​", "zero-width space"],
  ["​plp_abc", "leading zero-width space"],
  ["plp_abc‍", "zero-width joiner"],
  ["plp_abc﻿", "byte order mark"],
  ["plp_abc ", "non-breaking space"],
  ["plp_abcé", "Latin-1 letter"],
  ["plp_abc\u{1f600}", "astral character"],
];

test("a token of printable ASCII is accepted", () => {
  for (const value of accepted) {
    assert.doesNotThrow(() => new SecretToken(value), value);
  }
});

test("a token with any other character is rejected by the constructor", () => {
  for (const [value, description] of rejected) {
    assert.throws(
      () => new SecretToken(value),
      (error) => error instanceof TypeError,
      description,
    );
  }
});

test("the rejection names the offending code point and position", () => {
  assert.throws(
    () => new SecretToken("plp_abc​"),
    /found U\+200B at position 8/,
  );
  assert.throws(
    () => new SecretToken("éplp_abc"),
    /found U\+00E9 at position 1/,
  );
});

test("the rejection does not disclose the token", () => {
  const value = "plp_canary_do_not_leak​";
  try {
    new SecretToken(value);
    assert.fail("expected the token to be rejected");
  } catch (error) {
    for (const text of [error.message, String(error), inspect(error)]) {
      assert(!text.includes("plp_canary_do_not_leak"), text);
    }
  }
});

test("the client rejects an invalid token before any request is made", () => {
  assert.throws(
    () => new ProoflineClient({ token: "plp_abc​" }),
    (error) => error instanceof TypeError,
  );
});
