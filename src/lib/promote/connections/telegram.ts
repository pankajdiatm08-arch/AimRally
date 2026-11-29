/**
 * ═══════════════════════════════════════════════════════════════════════
 *  237 — THE TELEGRAM CONNECTOR (the free Bot API)
 * ═══════════════════════════════════════════════════════════════════════
 *  The organiser creates a bot with @BotFather, makes it an administrator of
 *  their channel, and pastes its token with the channel's @name. To connect,
 *  we ask Telegram three questions with that token — who is this bot
 *  (getMe), what is this channel (getChat), may the bot post there
 *  (getChatMember) — and connect only if all three answer yes. Sharing is one
 *  `sendMessage`, as plain text: no markup, so a pool title cannot inject any.
 *
 *  ALL HTTP GOES THROUGH A TRANSPORT:
 *
 *    live      `httpTelegramTransport` — POST https://api.telegram.org/bot<token>/<method>.
 *              Only when PROMOTE_TELEGRAM_LIVE=1. PROMOTE_TELEGRAM_API_BASE
 *              may point it at a stand-in (tests run one on localhost).
 *    dry-run   `dryRunTelegramTransport` — answers in-process, contacts
 *              nobody, and the screen says so. Never in production: there a
 *              server without the live switch has Telegram NOT AVAILABLE,
 *              because a production dry run would be a faked success.
 *
 *  ⚠️  THE TOKEN IS IN THE URL PATH. That is Telegram's design, and it is
 *      why nothing here builds an error from the URL, the request or the
 *      driver's exception — a fetch error can carry the URL. Every failure
 *      becomes a ConnectorError with a code and a fixed sentence.
 *
 *  DRY-RUN CONVENTIONS — deterministic, documented in docs/PROMOTE_CONNECTIONS.md
 *  and used by the probe, so the negative paths are testable without
 *  Telegram:
 *    · a token whose bot id starts 4010 is rejected outright (401 on getMe);
 *    · a bot id starting 4019 connects, then every post is rejected (401) —
 *      the shape of a token revoked in @BotFather after connecting;
 *    · a channel named @notfound… does not exist (400 chat not found);
 *    · a channel named @noadmin… has the bot as a plain member (cannot post);
 *    · a channel named @person… is a private chat with a person, not a channel.
 */
import { ConnectorError, type ChannelConnector, type TransportMode, type VerifiedTarget } from "./connector";
import { TELEGRAM_TARGET_PATTERN, TELEGRAM_TOKEN_PATTERN, telegramChannelLink } from "./vocabulary";

export type TelegramMethod = "getMe" | "getChat" | "getChatMember" | "sendMessage";

export type TelegramAnswer =
  | { ok: true; result: unknown }
  | { ok: false; errorCode: number; description: string; retryAfter: number | null };

export interface TelegramTransport {
  readonly mode: TransportMode;
  call(method: TelegramMethod, token: string, params: Record<string, unknown>): Promise<TelegramAnswer>;
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Telegram's own envelope, read defensively. Anything else is "unexpected". */
function readAnswer(json: unknown): TelegramAnswer | null {
  const r = obj(json);
  if (r.ok === true) return { ok: true, result: r.result };
  if (r.ok === false) {
    const params = obj(r.parameters);
    return {
      ok: false,
      errorCode: typeof r.error_code === "number" ? r.error_code : 0,
      description: typeof r.description === "string" ? r.description.slice(0, 200) : "",
      retryAfter: typeof params.retry_after === "number" ? params.retry_after : null,
    };
  }
  return null;
}

/** https only, or plain http to this machine (a test stand-in). Anything else is refused. */
export function safeApiBase(raw: string | undefined | null): string {
  const value = String(raw ?? "").trim().replace(/\/+$/, "");
  if (!value) return "https://api.telegram.org";
  try {
    const url = new URL(value);
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (url.protocol === "https:" || (url.protocol === "http:" && local)) return `${url.protocol}//${url.host}`;
  } catch {
    /* fall through */
  }
  return "https://api.telegram.org";
}

export function httpTelegramTransport(options: {
  apiBase?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
} = {}): TelegramTransport {
  const base = safeApiBase(options.apiBase);
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return {
    mode: "live",
    async call(method, token, params) {
      let res: Response;
      try {
        res = await doFetch(`${base}/bot${token}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(params),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
          cache: "no-store",
        });
      } catch {
        // The exception can carry the URL, and the URL carries the token.
        throw new ConnectorError("PLATFORM_UNREACHABLE", "Telegram did not answer.");
      }
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      const answer = readAnswer(json);
      if (!answer) throw new ConnectorError("PLATFORM_UNREACHABLE", "Telegram answered with something unexpected.");
      return answer;
    },
  };
}

/* ── the dry run ─────────────────────────────────────────────────────── */

function stableChatId(name: string): number {
  let h = 0;
  for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) % 1_000_000_000;
  return -1_000_000_000_000 - h;
}

let dryRunMessage = 1000;

export function dryRunTelegramTransport(): TelegramTransport {
  // getChatMember is asked with the NUMERIC id getChat answered, so the
  // dry run remembers which name each id came from.
  const nameOfId = new Map<string, string>();
  return {
    mode: "dry-run",
    async call(method, token, params) {
      const botId = token.split(":")[0] ?? "";
      const unauthorized: TelegramAnswer = { ok: false, errorCode: 401, description: "Unauthorized", retryAfter: null };
      if (botId.startsWith("4010")) return unauthorized;
      const chat = String(params.chat_id ?? "");
      const named = chat.startsWith("@") ? chat.slice(1).toLowerCase() : nameOfId.get(chat) ?? "";
      if (method === "getChat" && chat.startsWith("@")) nameOfId.set(String(stableChatId(chat)), named);

      switch (method) {
        case "getMe":
          return { ok: true, result: { id: Number(botId), is_bot: true, first_name: "Dry run", username: `dryrun_${botId}_bot` } };
        case "getChat": {
          if (named.startsWith("notfound")) {
            return { ok: false, errorCode: 400, description: "Bad Request: chat not found", retryAfter: null };
          }
          if (named.startsWith("person")) {
            return { ok: true, result: { id: Math.abs(stableChatId(chat)), type: "private", first_name: "A person" } };
          }
          const id = chat.startsWith("@") ? stableChatId(chat) : Number(chat);
          return {
            ok: true,
            result: { id, type: "channel", title: `Dry run ${chat}`, ...(chat.startsWith("@") ? { username: chat.slice(1) } : {}) },
          };
        }
        case "getChatMember":
          if (named.startsWith("noadmin")) {
            return { ok: true, result: { status: "member", user: { id: Number(botId), is_bot: true } } };
          }
          return {
            ok: true,
            result: { status: "administrator", can_post_messages: true, user: { id: Number(botId), is_bot: true } },
          };
        case "sendMessage":
          if (botId.startsWith("4019")) return unauthorized;
          dryRunMessage += 1;
          return { ok: true, result: { message_id: dryRunMessage, date: Math.floor(Date.now() / 1000), text: String(params.text ?? "") } };
      }
    },
  };
}

/* ── the connector ───────────────────────────────────────────────────── */

function failureFor(answer: Extract<TelegramAnswer, { ok: false }>, during: "connect" | "send"): ConnectorError {
  const d = answer.description.toLowerCase();
  if (answer.errorCode === 401 || answer.errorCode === 404) {
    return new ConnectorError("TOKEN_REJECTED", "Telegram did not accept the token.");
  }
  if (answer.errorCode === 429) {
    return new ConnectorError("PLATFORM_RATE_LIMITED", "Telegram asked us to slow down.", answer.retryAfter);
  }
  if (d.includes("chat not found")) return new ConnectorError("CHANNEL_NOT_FOUND", "Telegram could not find that channel.");
  if (answer.errorCode === 403 || d.includes("not enough rights") || d.includes("not a member")) {
    return new ConnectorError("BOT_CANNOT_POST", "The bot may not post in that channel.");
  }
  return during === "send"
    ? new ConnectorError("SEND_FAILED", "Telegram did not take the post.")
    : new ConnectorError("PLATFORM_UNREACHABLE", "Telegram answered with an error.");
}

export function telegramConnector(transport: TelegramTransport | null): ChannelConnector {
  if (!transport) {
    const refuse = async (): Promise<never> => {
      throw new ConnectorError("PLATFORM_NOT_AVAILABLE", "Posting to Telegram is not switched on for this server.");
    };
    return { platform: "telegram", available: false, mode: null, verify: refuse, send: refuse };
  }

  async function ask(method: TelegramMethod, token: string, params: Record<string, unknown>, during: "connect" | "send") {
    const answer = await transport!.call(method, token, params);
    if (!answer.ok) throw failureFor(answer, during);
    return obj(answer.result);
  }

  return {
    platform: "telegram",
    available: true,
    mode: transport.mode,

    async verify(credential, target): Promise<VerifiedTarget> {
      if (!TELEGRAM_TOKEN_PATTERN.test(credential)) {
        throw new ConnectorError("TOKEN_REJECTED", "That is not a Telegram bot token.");
      }
      if (!TELEGRAM_TARGET_PATTERN.test(target)) {
        throw new ConnectorError("CHANNEL_NOT_FOUND", "That is not a Telegram channel name or id.");
      }
      const me = await ask("getMe", credential, {}, "connect");
      if (me.is_bot !== true || typeof me.id !== "number") {
        throw new ConnectorError("TOKEN_REJECTED", "That token does not belong to a bot.");
      }
      const chat = await ask("getChat", credential, { chat_id: target }, "connect");
      const type = String(chat.type ?? "");
      if (!["channel", "supergroup", "group"].includes(type) || typeof chat.id !== "number") {
        throw new ConnectorError("TARGET_NOT_A_CHANNEL", "That is a person, not a channel or group.");
      }
      const member = await ask("getChatMember", credential, { chat_id: chat.id, user_id: me.id }, "connect");
      const status = String(member.status ?? "");
      const admin = status === "administrator" || status === "creator";
      const mayPost = type === "channel"
        ? admin && member.can_post_messages !== false
        : admin || (status === "member") || (status === "restricted" && member.can_send_messages === true);
      if (!mayPost) throw new ConnectorError("BOT_CANNOT_POST", "The bot may not post in that channel.");

      const username = typeof chat.username === "string" && chat.username ? chat.username : null;
      const canonical = username ? `@${username}` : String(chat.id);
      return {
        target: canonical,
        targetTitle: typeof chat.title === "string" ? chat.title.slice(0, 255) : null,
        accountName: typeof me.username === "string" ? me.username.slice(0, 120) : null,
        linkUrl: telegramChannelLink(canonical, username),
      };
    },

    async send(credential, target, text) {
      const message = await ask(
        "sendMessage",
        credential,
        { chat_id: target, text, link_preview_options: { is_disabled: false } },
        "send",
      );
      const id = message.message_id;
      if (typeof id !== "number") throw new ConnectorError("SEND_FAILED", "Telegram did not confirm the post.");
      return { messageRef: String(id) };
    },
  };
}
