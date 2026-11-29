import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aesGcmFileProvider, parseSecretsKey } from "@/lib/secrets/aesGcmFile";
import { redactCredentials } from "@/lib/secrets";
import { ConnectorError } from "./connector";
import { dryRunTelegramTransport, httpTelegramTransport, safeApiBase, telegramConnector } from "./telegram";
import { connectSchema } from "./schemas";
import { announcementFor } from "./service";
import type { ShareRecord } from "./types";
import { CONNECTION_LIMITS, telegramChannelLink } from "./vocabulary";

/**
 * 237 — the connection module's pure parts: the AES-GCM secret store, the
 * Telegram connector against both transports (the HTTP one against a real
 * local HTTP stand-in), the boundary, and the announcement built from data.
 *
 * Every credential here is built at run time, so no credential-shaped
 * literal sits in the tree for a scanner to trip over.
 */
const OWNER = "72370000-0000-4000-8000-0000000000a1";
const OTHER = "72370000-0000-4000-8000-0000000000b2";
const token = (botId: string) => `${botId}:${"Zq7".repeat(12)}`;

describe("the AES-256-GCM file store", () => {
  const dir = mkdtempSync(join(tmpdir(), "secrets-237-"));
  const key = parseSecretsKey("ab".repeat(32));

  it("accepts a 32-byte key as hex or base64 and refuses anything else", () => {
    expect(parseSecretsKey("ab".repeat(32))?.length).toBe(32);
    expect(parseSecretsKey(Buffer.alloc(32, 7).toString("base64"))?.length).toBe(32);
    expect(parseSecretsKey("short")).toBeNull();
    expect(parseSecretsKey("")).toBeNull();
    expect(parseSecretsKey(undefined)).toBeNull();
  });

  it("round-trips a value, and the file holds no trace of it", async () => {
    const store = aesGcmFileProvider({ key, dir });
    const value = token("7000000001");
    const ref = await store.put({ ownerId: OWNER, purpose: "promote.telegram", value });
    expect(ref).toMatch(/^aesgcm:[0-9a-f-]{36}$/);
    const file = readdirSync(dir).find((f) => ref.endsWith(f.replace(/\.json$/, "")));
    expect(file).toBeDefined();
    const raw = readFileSync(join(dir, file!), "utf8");
    expect(raw).not.toContain(value);
    expect(raw).not.toContain(value.split(":")[1]!);
    expect(await store.reveal({ ref, ownerId: OWNER, purpose: "promote.telegram" })).toBe(value);
  });

  it("will not reveal for another owner, another purpose, a swapped file or another key", async () => {
    const store = aesGcmFileProvider({ key, dir });
    const ref = await store.put({ ownerId: OWNER, purpose: "promote.telegram", value: token("7000000002") });
    await expect(store.reveal({ ref, ownerId: OTHER, purpose: "promote.telegram" })).rejects.toMatchObject({ code: "SECRET_NOT_FOUND" });
    await expect(store.reveal({ ref, ownerId: OWNER, purpose: "promote.other" })).rejects.toMatchObject({ code: "SECRET_NOT_FOUND" });

    // Copy OTHER's envelope over OWNER's id, relabelled as OWNER's: the AAD binds the id and owner.
    const theirs = await store.put({ ownerId: OTHER, purpose: "promote.telegram", value: token("7000000003") });
    const mineFile = join(dir, `${ref.slice(7)}.json`);
    const theirEnvelope = JSON.parse(readFileSync(join(dir, `${theirs.slice(7)}.json`), "utf8"));
    writeFileSync(mineFile, JSON.stringify({ ...theirEnvelope, owner: OWNER.toLowerCase() }));
    await expect(store.reveal({ ref, ownerId: OWNER, purpose: "promote.telegram" })).rejects.toMatchObject({ code: "SECRET_NOT_FOUND" });

    const other = aesGcmFileProvider({ key: parseSecretsKey("cd".repeat(32)), dir });
    await expect(other.reveal({ ref: theirs, ownerId: OTHER, purpose: "promote.telegram" })).rejects.toMatchObject({ code: "SECRET_KEY_MISMATCH" });
  });

  it("deletes idempotently, and without a key it refuses everything (fail closed)", async () => {
    const store = aesGcmFileProvider({ key, dir });
    const ref = await store.put({ ownerId: OWNER, purpose: "promote.telegram", value: token("7000000004") });
    expect(await store.destroy(ref)).toBe(true);
    expect(await store.destroy(ref)).toBe(false);
    await expect(store.reveal({ ref, ownerId: OWNER, purpose: "promote.telegram" })).rejects.toMatchObject({ code: "SECRET_NOT_FOUND" });
    const keyless = aesGcmFileProvider({ key: null, dir });
    await expect(keyless.put({ ownerId: OWNER, purpose: "promote.telegram", value: "x" })).rejects.toMatchObject({ code: "SECRETS_UNAVAILABLE" });
  });
});

describe("the Telegram connector, dry run", () => {
  const connector = telegramConnector(dryRunTelegramTransport());

  it("connects a channel the bot administers, with its canonical name and link", async () => {
    const v = await connector.verify(token("7000000010"), "@AimProbeChannel");
    expect(v).toMatchObject({ target: "@AimProbeChannel", accountName: "dryrun_7000000010_bot", linkUrl: "https://t.me/AimProbeChannel" });
    expect(connector.mode).toBe("dry-run");
  });

  it("refuses a rejected token, a missing channel, a plain member bot and a person", async () => {
    await expect(connector.verify(token("4010000001"), "@aimprobe")).rejects.toMatchObject({ code: "TOKEN_REJECTED" });
    await expect(connector.verify(token("7000000011"), "@notfound_x")).rejects.toMatchObject({ code: "CHANNEL_NOT_FOUND" });
    await expect(connector.verify(token("7000000012"), "@noadmin_x")).rejects.toMatchObject({ code: "BOT_CANNOT_POST" });
    await expect(connector.verify(token("7000000013"), "@person_x")).rejects.toMatchObject({ code: "TARGET_NOT_A_CHANNEL" });
    await expect(connector.verify("not-a-token", "@aimprobe")).rejects.toMatchObject({ code: "TOKEN_REJECTED" });
  });

  it("posts, and a token revoked since connecting is TOKEN_REJECTED on the post", async () => {
    const sent = await connector.send(token("7000000014"), "@aimprobe", "hello");
    expect(sent.messageRef).toMatch(/^\d+$/);
    await connector.verify(token("4019000001"), "@aimprobe");
    await expect(connector.send(token("4019000001"), "@aimprobe", "hello")).rejects.toMatchObject({ code: "TOKEN_REJECTED" });
  });

  it("is NOT AVAILABLE without a transport — never a faked success", async () => {
    const off = telegramConnector(null);
    expect(off.available).toBe(false);
    await expect(off.verify(token("7000000015"), "@aimprobe")).rejects.toMatchObject({ code: "PLATFORM_NOT_AVAILABLE" });
  });
});

describe("the Telegram connector, over HTTP, against a local stand-in", () => {
  let server: ReturnType<typeof createServer>;
  let base = "";
  const seen: { path: string; body: string }[] = [];

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ path: req.url ?? "", body });
        const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? "");
        const tok = m?.[1] ?? "";
        const method = m?.[2] ?? "";
        const send = (status: number, json: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(json));
        };
        if (tok.startsWith("4010")) return send(401, { ok: false, error_code: 401, description: "Unauthorized" });
        if (method === "getMe") return send(200, { ok: true, result: { id: 7000000020, is_bot: true, username: "stub_bot" } });
        if (method === "getChat") return send(200, { ok: true, result: { id: -1001234567890, type: "channel", title: "Stub", username: "stubchannel" } });
        if (method === "getChatMember") return send(200, { ok: true, result: { status: "administrator", can_post_messages: true } });
        if (method === "sendMessage") {
          if (JSON.parse(body).chat_id === "@slowdown") {
            return send(429, { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 7 } });
          }
          return send(200, { ok: true, result: { message_id: 77 } });
        }
        return send(404, { ok: false, error_code: 404, description: "Not Found" });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("asks getMe, getChat and getChatMember, then posts plain text", async () => {
    const connector = telegramConnector(httpTelegramTransport({ apiBase: base }));
    const t = token("7000000020");
    const v = await connector.verify(t, "@stubchannel");
    expect(v.target).toBe("@stubchannel");
    const sent = await connector.send(t, "@stubchannel", "Pool: join here https://example.org/x");
    expect(sent.messageRef).toBe("77");
    expect(seen.map((s) => s.path.replace(t, "<token>"))).toEqual([
      "/bot<token>/getMe", "/bot<token>/getChat", "/bot<token>/getChatMember", "/bot<token>/sendMessage",
    ]);
    // Plain text: no parse_mode, so a pool title cannot carry markup.
    expect(JSON.parse(seen[3]!.body)).not.toHaveProperty("parse_mode");
  });

  it("maps 401 to TOKEN_REJECTED and 429 to PLATFORM_RATE_LIMITED, and no error carries the token", async () => {
    const connector = telegramConnector(httpTelegramTransport({ apiBase: base }));
    const bad = token("4010000020");
    const e1 = await connector.verify(bad, "@stubchannel").then(() => null, (e: unknown) => e as ConnectorError);
    expect(e1).toMatchObject({ code: "TOKEN_REJECTED" });
    expect(String(e1?.message)).not.toContain(bad.split(":")[1]!);
    const e2 = await connector.send(token("7000000021"), "@slowdown", "x").then(() => null, (e: unknown) => e as ConnectorError);
    expect(e2).toMatchObject({ code: "PLATFORM_RATE_LIMITED", retryAfter: 7 });
  });

  it("an unreachable platform is PLATFORM_UNREACHABLE with a fixed sentence, not the URL", async () => {
    const t = token("7000000022");
    const connector = telegramConnector(httpTelegramTransport({ apiBase: "http://127.0.0.1:1", timeoutMs: 2000 }));
    const e = await connector.verify(t, "@stubchannel").then(() => null, (x: unknown) => x as ConnectorError);
    expect(e).toMatchObject({ code: "PLATFORM_UNREACHABLE" });
    expect(String(e?.message)).not.toContain(t);
    expect(String(e?.stack ?? "")).not.toContain(t);
  });

  it("refuses an API base that is neither https nor this machine", () => {
    expect(safeApiBase("http://evil.example.org")).toBe("https://api.telegram.org");
    expect(safeApiBase("https://proxy.example.org/")).toBe("https://proxy.example.org");
    expect(safeApiBase("http://127.0.0.1:9999")).toBe("http://127.0.0.1:9999");
    expect(safeApiBase(undefined)).toBe("https://api.telegram.org");
  });
});

describe("the boundary", () => {
  it("refuses a malformed token without echoing it, and a token pasted as the name", () => {
    const pasted = token("7000000030");
    const bad = connectSchema.safeParse({ platform: "telegram", label: "My channel", target: "@aimprobe", credential: "abc:123" });
    expect(bad.success).toBe(false);
    expect(JSON.stringify(bad.error?.issues)).not.toContain("abc:123");
    const asName = connectSchema.safeParse({ platform: "telegram", label: pasted, target: "@aimprobe", credential: pasted });
    expect(asName.success).toBe(false);
    expect(JSON.stringify(asName.error?.issues)).not.toContain(pasted);
  });

  it("lets an unavailable platform through to its connector's own honest refusal", () => {
    const r = connectSchema.safeParse({ platform: "whatsapp_business", label: "WA", target: "x", credential: "y" });
    expect(r.success).toBe(true);
  });

  it("accepts a 120-character Unicode name and refuses 121", () => {
    const name = "हिंदी बीपीएससी समूह ✨ ".repeat(10).slice(0, 120);
    expect(connectSchema.safeParse({ platform: "telegram", label: name, target: "@aimprobe", credential: token("7000000031") }).success).toBe(true);
    expect(connectSchema.safeParse({ platform: "telegram", label: `${name}x`, target: "@aimprobe", credential: token("7000000031") }).success).toBe(false);
  });

  it("redacts anything token-shaped from text that might reach a log", () => {
    const t = token("7000000032");
    expect(redactCredentials(`POST https://api.telegram.org/bot${t}/sendMessage failed`)).not.toContain(t.split(":")[1]!);
    expect(redactCredentials("value=hunter22secret", ["hunter22secret"])).toBe("value=[redacted]");
  });
});

describe("the announcement is built from data, by 228's template code", () => {
  const share = (templates: Record<string, string>, language = "hi"): ShareRecord => ({
    shareId: "s", created: true, status: "pending", dryRun: null, messageRef: null, errorCode: null,
    createdAt: "", finishedAt: null,
    connection: { id: "c", platform: "telegram", label: "Mine", target: "@aimprobe", myChannelRef: "my_0d4e55f4-1111-4111-8111-000000000001" },
    campaign: { id: "0d4e55f4-2222-4222-8222-000000000002", title: "BPSC prelims sprint", perLearnerPaise: 9900, verticalKey: "bpsc", status: "gathering_learners" },
    language, templates, sharesLastHour: 0,
  });

  it("fills the pool's language version with the tracked link and the price", () => {
    const text = announcementFor(share({ en: "EN {{title}} {{url}}", hi: "HI {{title}} {{price}} {{url}}" }), "https://aim.example");
    expect(text.startsWith("HI BPSC prelims sprint")).toBe(true);
    expect(text).toContain("₹99");
    expect(text).toContain("/campaigns/0d4e55f4-2222-4222-8222-000000000002?src=my_0d4e55f4-1111-4111-8111-000000000001");
  });

  it("refuses rather than fall back to wording written in code", () => {
    expect(() => announcementFor(share({}), "https://aim.example")).toThrowError(ConnectorError);
  });

  it("forms a channel link only where Telegram has one", () => {
    expect(telegramChannelLink("@abcde", "abcde")).toBe("https://t.me/abcde");
    expect(telegramChannelLink("-1001234567890", null)).toBe("https://t.me/c/1234567890");
    expect(telegramChannelLink("-123456", null)).toBeNull();
  });
});

describe("the numbers match migration 237", () => {
  const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "237_promote_channel_connections.sql"), "utf8");
  it("pins every limit the functions enforce", () => {
    expect(sql).toContain(`if v_count >= ${CONNECTION_LIMITS.maxConnections} then`);
    expect(sql).toContain(`at most ${CONNECTION_LIMITS.sharesPerConnectionPerHour} posts an hour to one channel`);
    expect(sql).toContain(`at most ${CONNECTION_LIMITS.sharesPerOwnerPerHour} posts an hour across your channels`);
    expect(sql).toContain(`interval '${CONNECTION_LIMITS.inFlightSeconds / 60} minutes'`);
    expect(sql).toMatch(/'enablePromoteChannelConnections',[\s\S]*?'none', false, false, false,\s*false, true, 'enablePromoteChannels'/);
  });
});
