// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import test from "node:test";
import { harness } from "./harness.ts";

test("the MyGo entry launches the local player with the current session over stdin", async () => {
  const { plugin, host, calls } = await harness(() => ({}), { signedIn: true });
  const url = `http://127.0.0.1:32100/#${"a".repeat(64)}`;
  const opened: string[] = [];
  const input: string[] = [];
  let launches = 0;
  let kills = 0;
  Object.assign(host, {
    dir: "C:/MyGo Plugins/netease",
    openURL: (address: string) => opened.push(address),
    spawn(command: string, args: string[]) {
      launches++;
      assert.equal(command, "node");
      assert.deepEqual(args, ["C:/MyGo Plugins/netease/together.mjs"]);
      return {
        write: (value: string) => input.push(value),
        closeStdin() {},
        readLine: async () => url,
        wait: () => new Promise(() => {}),
        kill: () => kills++,
      };
    },
  });

  const page = await plugin.browse({ page: "listen-together" });
  assert.equal(launches, 0);
  const link = page.sections[0].links?.[0].page;
  assert.ok(link);
  await Promise.all([plugin.browse({ page: link }), plugin.browse({ page: link })]);
  assert.equal(launches, 1);
  assert.deepEqual(opened, [url]);
  assert.equal(input.length, 1);
  assert.equal(JSON.parse(input[0]).cookies.MUSIC_U, "test-session");
  await plugin.browse({ page: link });
  assert.equal(launches, 1);
  assert.deepEqual(opened, [url, url]);
  await plugin.signOut();
  assert.equal(kills, 1);
  await assert.rejects(plugin.browse({ page: link }), { code: "signIn" });
  assert.deepEqual(
    calls.map(({ path }) => path),
    ["/api/logout"],
  );
});
