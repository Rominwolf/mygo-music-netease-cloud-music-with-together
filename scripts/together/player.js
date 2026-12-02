// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

const $ = (id) => document.getElementById(id);
const audio = $("audio");
const token = location.hash.slice(1) || sessionStorage.getItem("listen-together-token");
if (location.hash && /^[a-f0-9]{64}$/.test(token)) {
  sessionStorage.setItem("listen-together-token", token);
  history.replaceState(null, "", "/");
}

let activeRoom;
let roomKnown = false;
let queue = [];
let queueName = "房间歌单";
let current;
let lastSong;
let wasPlaying = false;
let busy = false;
let requests = Promise.resolve();

function rpc(action, data = {}) {
  const pending = requests.then(async () => {
    const response = await fetch(`/api/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(data),
    });
    if (response.status === 403) throw new Error("请从 MyGo Music 重新打开一起听播放器");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "请求失败");
    return result;
  });
  requests = pending.catch(() => {});
  return pending;
}

function reportError(error) {
  $("status").textContent = error.message;
}

async function act(work) {
  if (busy) return;
  busy = true;
  controls();
  $("status").textContent = "";
  try {
    await work();
  } catch (error) {
    reportError(error);
  } finally {
    busy = false;
    controls();
  }
}

function controls() {
  $("create").disabled = busy || !roomKnown || Boolean(activeRoom);
  $("join").querySelector("button").disabled = $("create").disabled;
  for (const id of ["end", "refresh"]) $(id).disabled = busy;
  $("publish").querySelector("button").disabled = busy;
  $("sync").disabled = busy || !current || lastSong !== current || !activeRoom;
  for (const button of $("queue").querySelectorAll("button")) button.disabled = busy;
}

function renderRoom(room, users = []) {
  if (room?.roomId !== activeRoom?.roomId) {
    current = undefined;
    lastSong = undefined;
    wasPlaying = false;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    $("now-playing").textContent = "从歌单中选择歌曲";
    renderQueue({ name: "房间歌单", tracks: [] });
  }
  roomKnown = true;
  activeRoom = room;
  $("room-id").textContent = room ? `房间 ${room.roomId}` : "当前未加入房间";
  $("create").hidden = $("join").hidden = Boolean(room);
  $("end").hidden = $("room-info").hidden = $("publish").hidden = !room;
  $("members").replaceChildren(
    ...users.map((member) => {
      const item = document.createElement("li");
      item.textContent = member.nickname || member.userId || "听众";
      return item;
    }),
  );
  updateInvite();
  controls();
}

function updateInvite() {
  const input = $("invite");
  if (activeRoom?.inviterId) {
    const url = new URL("https://st.music.163.com/listen-together/share/");
    url.search = new URLSearchParams({
      songId: current?.id || queue[0]?.id || "1372188635",
      roomId: activeRoom.roomId,
      inviterId: activeRoom.inviterId,
    });
    input.value = url.href;
  } else input.value = "";
  $("copy").disabled = !input.value;
}

function renderQueue({ name, tracks }) {
  queue = tracks;
  queueName = name;
  $("queue-title").textContent = `${name} · ${tracks.length} 首`;
  $("queue").replaceChildren(
    ...tracks.map((track) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = [track.name, track.artists.map((artist) => artist.name).join("、")]
        .filter(Boolean)
        .join(" · ");
      if (track.id === current?.id) button.setAttribute("aria-current", "true");
      button.addEventListener("click", () => void act(() => selectTrack(track)));
      item.append(button);
      return item;
    }),
  );
  updateInvite();
  controls();
}

async function refresh() {
  const { room, users } = await rpc("status");
  renderRoom(room, users);
  if (room) renderQueue(await rpc("queue"));
}

async function enter(room) {
  renderRoom(room);
  await rpc("check");
  await refresh();
}

async function selectTrack(track) {
  const { url } = await rpc("stream", { songId: track.id });
  current = track;
  wasPlaying = false;
  audio.src = url;
  $("now-playing").textContent = track.name;
  renderQueue({ name: queueName, tracks: queue });
  await audio.play();
}

function snapshot() {
  return {
    songId: current.id,
    progress: Math.max(0, Math.floor(audio.currentTime * 1000)),
    playStatus: audio.paused || audio.ended ? "PAUSE" : "PLAY",
  };
}

function report(commandType, formerSongId) {
  if (!activeRoom || !current) return;
  const playback = snapshot();
  if (commandType === "PAUSE") playback.playStatus = "PAUSE";
  return rpc("playback", { ...playback, commandType, formerSongId }).catch(reportError);
}

audio.addEventListener("playing", () => {
  if (!activeRoom || !current || wasPlaying) return;
  wasPlaying = true;
  const former = lastSong;
  lastSong = current;
  void report(former?.id === current.id ? "PLAY" : "GOTO", former?.id);
  controls();
});
audio.addEventListener("pause", () => {
  if (!wasPlaying || !audio.paused || audio.ended) return;
  wasPlaying = false;
  void report("PAUSE");
});
audio.addEventListener("seeked", () => {
  if (lastSong === current) void report("seek");
});
audio.addEventListener("ended", () => {
  wasPlaying = false;
  void report("PAUSE");
  const index = queue.includes(current)
    ? queue.indexOf(current)
    : queue.findIndex((track) => track.id === current?.id);
  if (index >= 0) void act(() => selectTrack(queue[(index + 1) % queue.length]));
});
audio.addEventListener("error", () => {
  if (current) {
    wasPlaying = false;
    if (lastSong === current) void report("PAUSE");
    $("status").textContent = "音频加载失败，请重新选择歌曲";
  }
});

$("create").addEventListener("click", () => void act(async () => enter(await rpc("create"))));
$("refresh").addEventListener("click", () => void act(refresh));
$("end").addEventListener(
  "click",
  () =>
    void act(async () => {
      await rpc("end");
      renderRoom(null);
    }),
);
$("sync").addEventListener("click", () => void report("seek"));
$("copy").addEventListener(
  "click",
  () =>
    void act(async () => {
      await navigator.clipboard.writeText($("invite").value);
      $("status").textContent = "已复制网易云邀请链接";
    }),
);
for (const [form, submit] of [
  ["join", async (values) => enter(await rpc("join", values))],
  ["publish", async (values) => renderQueue(await rpc("publish", values))],
]) {
  $(form).addEventListener("submit", (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of Object.keys(values)) values[key] = values[key].trim();
    void act(() => submit(values));
  });
}

let heartbeatPending = false;
setInterval(() => {
  if (busy || heartbeatPending || !activeRoom || !current || lastSong !== current) return;
  heartbeatPending = true;
  void rpc("heartbeat", snapshot())
    .catch(reportError)
    .finally(() => {
      heartbeatPending = false;
    });
}, 10000);

void act(async () => {
  $("account").textContent = (await rpc("account")).name;
  await refresh();
});
