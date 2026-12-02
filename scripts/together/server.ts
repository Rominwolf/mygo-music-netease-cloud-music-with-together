// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { stream } from "../../src/playback.js";
import { requireAccount } from "../../src/session.js";
import type { Account, Cookies, Host } from "../../src/types.js";
import { id } from "../../src/utils.js";
import { createRoomController } from "./room.ts";

interface Startup {
  account: Account;
  cookies: Cookies;
  quality: string;
}

const assets = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/player.js": { file: "player.js", type: "text/javascript; charset=utf-8" },
  "/player.css": { file: "player.css", type: "text/css; charset=utf-8" },
};

async function readBody(source: AsyncIterable<Buffer>, maxBytes: number) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of source) {
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error("请求过长");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export async function startTogetherPlayer(config: Startup) {
  const storage = new Map<string, unknown>(
    Object.entries({ account: config.account, cookies: config.cookies }),
  );
  const runtime: Host = {
    storage: {
      get: (key) => storage.get(key),
      set: (key, value) => void storage.set(key, value),
      remove: (key) => void storage.delete(key),
    },
    setting: (key) => (key === "quality" ? config.quality : ""),
    language: () => "zh-CN",
    t: (text) => text,
    crypto: {
      md5: (text) => createHash("md5").update(text).digest("hex"),
      aesEcbEncrypt: (key, text) => {
        const cipher = createCipheriv("aes-128-ecb", key, null);
        return cipher.update(text, "utf8", "hex") + cipher.final("hex");
      },
    },
    signInPrompt: () => {},
    webSignIn: async () => {
      throw new Error("请在 MyGo Music 中登录");
    },
  };
  Object.assign(globalThis, { host: runtime });
  requireAccount();

  const room = createRoomController();
  const token = randomBytes(32).toString("hex");
  let audio: { path: string; stream: Awaited<ReturnType<typeof stream>> } | undefined;
  let control: Promise<unknown> = Promise.resolve();
  const actions = {
    account: () => ({ name: requireAccount().name, id: requireAccount().id }),
    status: room.status,
    create: room.create,
    join: (body: Record<string, unknown>) => room.join(body.roomId, body.inviterId),
    check: room.check,
    end: room.end,
    queue: room.queue,
    publish: (body: Record<string, unknown>) => room.publish(body.playlistId),
    playback: (body: Record<string, unknown>) => room.playback(body, false),
    heartbeat: (body: Record<string, unknown>) => room.playback(body, true),
    async stream(body: Record<string, unknown>) {
      const source = await stream({ id: id(body.songId) });
      if (!/(^|\.)(music\.126\.net|music\.163\.com)$/.test(new URL(source.url).hostname)) {
        throw new Error("网易云返回了未知的音频服务器");
      }
      audio = { path: `/audio/${randomBytes(24).toString("hex")}`, stream: source };
      return { url: audio.path };
    },
  };

  async function serve(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== origin)) {
      res.writeHead(403).end();
      return;
    }
    const path = req.url ?? "";
    if (req.method === "GET" && Object.hasOwn(assets, path)) {
      const asset = assets[path as keyof typeof assets];
      const contents = await readFile(new URL(`./together/${asset.file}`, import.meta.url));
      res.writeHead(200, { "Content-Type": asset.type }).end(contents);
      return;
    }
    if (req.method === "GET" && audio && path === audio.path) {
      await sendAudio(req, res, audio.stream);
      return;
    }
    const action = path.slice("/api/".length);
    if (req.method !== "POST" || !path.startsWith("/api/") || !Object.hasOwn(actions, action)) {
      res.writeHead(404).end();
      return;
    }
    if (
      req.headers.authorization !== `Bearer ${token}` ||
      req.headers["content-type"] !== "application/json"
    ) {
      res.writeHead(403).end();
      return;
    }
    const body = await readBody(req, 8192);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("请求格式无效");
    const run = actions[action as keyof typeof actions];
    const pending = control.then<unknown>(() => run(body as Record<string, unknown>));
    control = pending.catch(() => {});
    const result = await pending;
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result ?? null));
  }

  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
    void serve(req, res).catch((error: unknown) => {
      if (res.headersSent) res.destroy();
      else
        res.writeHead(400, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            error: error instanceof Error ? error.message : "请求失败",
          }),
        );
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("本地播放器启动失败");
  const authority = `127.0.0.1:${bound.port}`;
  const origin = `http://${authority}`;
  return { server, url: `${origin}/#${token}` };
}

async function sendAudio(
  req: IncomingMessage,
  res: ServerResponse,
  source: Awaited<ReturnType<typeof stream>>,
) {
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  const range = req.headers.range;
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) {
    res.writeHead(416).end();
    return;
  }
  const response = await fetch(source.url, {
    headers: {
      ...source.headers,
      "Accept-Encoding": "identity",
      ...(range ? { Range: range } : {}),
    },
    redirect: "error",
    signal: controller.signal,
  });
  if (!response.ok || !response.body) {
    void response.body?.cancel();
    res.writeHead(response.status === 416 ? 416 : 502).end();
    return;
  }
  for (const key of ["accept-ranges", "content-range", "content-length"]) {
    const value = response.headers.get(key);
    if (value) res.setHeader(key, value);
  }
  const types: Record<string, string> = { mp3: "mpeg", m4a: "mp4" };
  res.writeHead(response.status, { "Content-Type": `audio/${types[source.type] ?? source.type}` });
  await pipeline(Readable.fromWeb(response.body as ReadableStream), res);
}

if (process.argv[1] && process.argv[1].endsWith("together.mjs")) {
  const config = (await readBody(process.stdin, 65536)) as Startup;
  const { url } = await startTogetherPlayer(config);
  console.log(url);
}
