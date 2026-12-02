// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import { load, requireAccount, session } from "./session.js";
import type { Browse, HostProcess } from "./types.js";
import { fail, tr } from "./utils.js";

let helper: HostProcess | undefined;
let opening: Promise<void> | undefined;
let address: string | undefined;

export function closeTogetherPlayer() {
  const child = helper;
  helper = undefined;
  address = undefined;
  opening = undefined;
  try {
    child?.kill();
  } catch {
    // A helper that already exited needs no cleanup.
  }
}

async function launch() {
  const account = requireAccount();
  const generation = session.epoch;
  if (!host.spawn || !host.openURL || !host.dir) {
    throw fail(
      "unsupported",
      tr("This MyGo Music installation cannot open the Listen Together player."),
    );
  }
  if (address) {
    host.openURL(address);
    return;
  }
  let child: HostProcess;
  try {
    child = await host.spawn("node", [`${host.dir}/together.mjs`]);
  } catch {
    throw fail("setup", tr("Install Node.js 22 on PATH and allow the plugin to run node."));
  }
  if (generation !== session.epoch) {
    child.kill();
    return;
  }
  helper = child;
  try {
    await child.write(
      JSON.stringify({ account, cookies: load("cookies", {}), quality: host.setting("quality") }),
    );
    await child.closeStdin();
    const url = (await child.readLine())?.trim();
    if (helper !== child || generation !== session.epoch) return;
    if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}$/.test(url)) {
      throw fail(
        "setup",
        tr("The Listen Together player could not start. Check your Node.js installation."),
      );
    }
    address = url;
    void Promise.resolve(child.wait()).then(forget, forget);
    host.openURL(url);
  } catch (error) {
    forget();
    try {
      child.kill();
    } catch {
      // The process may have exited during startup.
    }
    throw error;
  }

  function forget() {
    if (helper === child) {
      helper = undefined;
      address = undefined;
    }
  }
}

export async function togetherPage(open: boolean): Promise<Browse> {
  if (open) {
    const pending = (opening ??= launch());
    try {
      await pending;
    } finally {
      if (opening === pending) opening = undefined;
    }
  }
  return {
    title: tr("Listen Together"),
    description: tr(
      open
        ? "The player opens in your browser."
        : "Host a NetEase Listen Together room in your browser.",
    ),
    sections: [
      { links: [{ title: tr("Open Listen Together player"), page: "listen-together/open" }] },
    ],
  };
}
