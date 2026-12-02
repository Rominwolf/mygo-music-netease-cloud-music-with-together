// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { once } from "node:events";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { root } from "../../scripts/metadata.ts";
import { EAPI_KEY } from "../fixtures/protocol.ts";
import type * as Player from "../../scripts/together/server.ts";

test(
  "the shipped helper starts as a standalone process and reads login information from stdin",
  { timeout: 10000 },
  async (t) => {
    const child = spawn(process.execPath, [resolve(root, "dist/plugin/together.mjs")], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout });
    const ready = once(lines, "line");
    child.stdin.end(
      JSON.stringify({
        account: { id: "7", name: "Host" },
        cookies: { MUSIC_U: "test-session" },
        quality: "",
      }),
    );
    const [address] = await Promise.race([
      ready,
      once(child, "exit").then(([code]) => {
        throw new Error(`Player exited with ${code}`);
      }),
    ]);
    const { origin, hash } = new URL(address as string);
    const response = await fetch(`${origin}/api/account`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${hash.slice(1)}` },
      body: "{}",
    });
    assert.deepEqual(await response.json(), { id: "7", name: "Host" });
  },
);

test("the packaged player manages rooms, sends playback state and serves seekable audio", async (t) => {
  const nativeFetch = globalThis.fetch;
  const recipient = "m1.music.126.net";
  const calls: { path: string; payload: Record<string, unknown> }[] = [];
  let room: string | undefined;
  let ends = false;
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const { pathname } = url;
    if (url.hostname === recipient) {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("range"), "bytes=1-2");
      assert.equal(headers.get("referer"), "https://music.163.com/");
      assert.equal(headers.has("cookie"), false);
      return new Response("ab", { status: 206, headers: { "Content-Range": "bytes 1-2/10" } });
    }
    if (pathname === "/weapi/listen/together/status/get") {
      return Response.json({
        code: 200,
        data: { inRoom: !!room, roomInfo: { roomId: room, roomUsers: [{ nickname: "Guest" }] } },
      });
    }
    if (pathname === "/api/v6/playlist/detail") {
      return Response.json({
        code: 200,
        playlist: { id: 99, name: "Mix", trackIds: [{ id: 20 }, { id: 10 }] },
      });
    }
    assert.equal(url.hostname, "interfacepc.music.163.com");
    const form = new URLSearchParams(String(init?.body));
    const decoder = createDecipheriv("aes-128-ecb", EAPI_KEY, null);
    const encoded = form.get("params");
    assert.ok(encoded);
    const [, json] = (decoder.update(encoded, "hex", "utf8") + decoder.final("utf8")).split(
      "-36cd479b6b5-",
    );
    const payload = JSON.parse(json) as Record<string, unknown>;
    calls.push({ path: pathname, payload });
    switch (pathname) {
      case "/eapi/listen/together/room/create":
        room = "room-1";
        return Response.json({ code: 200, data: { roomInfo: { roomId: room } } });
      case "/eapi/listen/together/play/invitation/accept":
        room = String(payload.roomId);
        break;
      case "/eapi/listen/together/sync/playlist/get":
        return Response.json({
          code: 200,
          data: { playlist: { displayList: { result: [20, 10] } } },
        });
      case "/eapi/listen/together/end/v2":
        if (ends) room = undefined;
        return Response.json({ code: 200, data: { success: ends } });
      case "/eapi/v3/song/detail":
        return Response.json({
          code: 200,
          songs: [
            { id: 10, name: "Ten" },
            { id: 20, name: "Twenty" },
          ],
        });
      case "/eapi/song/enhance/player/url/v1":
        return Response.json({
          code: 200,
          data: [{ id: 20, url: `https://${recipient}/song.mp3`, type: "mp3" }],
        });
      default:
        assert.match(
          pathname,
          /^\/eapi\/listen\/together\/(room\/check|sync\/list\/command\/report|play\/command\/report|heartbeat)$/,
        );
    }
    return Response.json({ code: 200 });
  });

  const { startTogetherPlayer } = (await import(
    pathToFileURL(resolve(root, "dist/plugin/together.mjs")).href
  )) as typeof Player;
  const { server, url } = await startTogetherPlayer({
    account: { id: "7", name: "Host" },
    cookies: { MUSIC_U: "test-session" },
    quality: "",
  });
  t.after(() => {
    server.close();
    Reflect.deleteProperty(globalThis, "host");
  });
  const { origin, hash } = new URL(url);
  const send = (action: string, data = {}, token = hash.slice(1), from = origin) =>
    nativeFetch(`${origin}/api/${action}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        Origin: from,
      },
      body: JSON.stringify(data),
    });
  const call = async (action: string, data = {}) => {
    const response = await send(action, data);
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };

  assert.match(await (await nativeFetch(origin)).text(), /<audio/);
  assert.equal((await nativeFetch(`${origin}/player.js`)).status, 200);
  assert.equal((await send("create", {}, "wrong")).status, 403);
  assert.equal((await send("create", {}, hash.slice(1), "https://example.com")).status, 403);
  assert.deepEqual(await call("status"), { room: null, users: [] });
  assert.deepEqual(await call("create"), { roomId: "room-1", inviterId: "7" });
  await call("check");
  assert.deepEqual((await call("status")).users, [{ nickname: "Guest" }]);
  for (const queue of [await call("queue"), await call("publish", { playlistId: "99" })]) {
    assert.deepEqual(
      queue.tracks.map(({ id }: { id: string }) => id),
      ["20", "10"],
    );
  }
  const media = await call("stream", { songId: "20" });
  const range = await nativeFetch(`${origin}${media.url}`, { headers: { Range: "bytes=1-2" } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("content-range"), "bytes 1-2/10");
  assert.equal(await range.text(), "ab");

  for (const commandType of ["GOTO", "PLAY", "PAUSE", "seek"]) {
    await call("playback", {
      songId: "20",
      commandType,
      progress: 1234,
      playStatus: commandType === "PAUSE" ? "PAUSE" : "PLAY",
    });
  }
  await call("heartbeat", { songId: "20", progress: 1234, playStatus: "PLAY" });
  const reports = calls.filter(({ path }) => path.endsWith("/play/command/report"));
  assert.deepEqual(
    reports.map(({ payload }) => JSON.parse(String(payload.commandInfo)).clientSeq),
    [2, 3, 4, 5],
  );
  assert.deepEqual(JSON.parse(String(reports[0].payload.commandInfo)), {
    commandType: "GOTO",
    progress: 1234,
    playStatus: "PLAY",
    formerSongId: "-1",
    targetSongId: "20",
    clientSeq: 2,
  });
  const playlist = calls.find(({ path }) => path.endsWith("/sync/list/command/report"));
  assert.deepEqual(JSON.parse(String(playlist?.payload.playlistParam)), {
    commandType: "REPLACE",
    version: [{ userId: "7", version: 1 }],
    anchorSongId: "",
    anchorPosition: -1,
    displayList: ["20", "10"],
    randomList: ["20", "10"],
  });
  assert.equal((await send("end")).status, 400);
  assert.equal((await call("status")).room.roomId, "room-1");
  ends = true;
  await call("end");
  assert.equal(
    (await send("heartbeat", { songId: "20", progress: 1234, playStatus: "PLAY" })).status,
    400,
  );
  assert.deepEqual(await call("join", { roomId: "room-2", inviterId: "42" }), {
    roomId: "room-2",
    inviterId: "42",
  });
});
