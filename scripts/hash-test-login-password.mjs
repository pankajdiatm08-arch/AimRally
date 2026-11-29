#!/usr/bin/env node
import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";

const password = process.argv[2];
if (!password || password.length < 8) {
  console.error("Usage: npm run test-login:hash -- 'a password of at least 8 characters'");
  process.exit(1);
}
const derive = promisify(scrypt);
const N = 32768;
const r = 8;
const p = 1;
const salt = randomBytes(16);
const hash = await derive(password, salt, 32, { N, r, p, maxmem: 128 * 1024 * 1024 });
console.log(`scrypt$${N}$${r}$${p}$${salt.toString("base64url")}$${Buffer.from(hash).toString("base64url")}`);
