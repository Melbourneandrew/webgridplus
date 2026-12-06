import { randomBytes, timingSafeEqual } from "node:crypto";
import { argon2id } from "@noble/hashes/argon2.js";

// Matches the origin's node-argon2 parameters and PHC format.
const options = { m: 19456, t: 2, p: 1, dkLen: 32 };
const prefix = "$argon2id$v=19$m=19456,t=2,p=1$";
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/=+$/, "");

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return prefix + encode(salt) + "$" + encode(argon2id(password, salt, options));
}

export async function verifyPasswordHash(hash: string, password: string) {
  if (!hash.startsWith(prefix)) return false;
  const match = /^([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/.exec(hash.slice(prefix.length));
  if (!match) return false;
  const expected = Buffer.from(match[2], "base64");
  return timingSafeEqual(expected, argon2id(password, Buffer.from(match[1], "base64"), options));
}
