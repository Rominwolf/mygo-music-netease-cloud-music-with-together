// SPDX-FileCopyrightText: 2026 Kaede Akino
// SPDX-License-Identifier: AGPL-3.0-or-later

import { eapi, weapi } from "../../src/api.js";
import { playlistRaw } from "../../src/playlists.js";
import { requireAccount } from "../../src/session.js";
import { details } from "../../src/tracks.js";
import type { ID } from "../../src/types.js";
import { id } from "../../src/utils.js";

const path = "/api/listen/together";

interface RoomInfo {
  roomId?: ID;
  inviterId?: ID;
  roomUsers?: { userId?: ID; nickname?: string }[];
}

type RoomResponse = { data?: { inRoom?: boolean; roomInfo?: RoomInfo } };

function roomID(value: unknown) {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  if (!/^[\w-]{1,128}$/.test(text)) throw new Error("房间 ID 无效");
  return text;
}

export function createRoomController() {
  let active: { roomId: string; inviterId?: string } | undefined;
  let sequence = 0;

  function currentRoom() {
    if (!active) throw new Error("请先创建或加入房间");
    return active.roomId;
  }

  return {
    async status() {
      const { data } = await weapi<RoomResponse>(`${path}/status/get`, {});
      if (typeof data?.inRoom !== "boolean") throw new Error("网易云未返回房间状态");
      if (!data.inRoom) {
        active = undefined;
        return { room: null, users: [] };
      }
      const info = data.roomInfo;
      const roomId = roomID(info?.roomId);
      const inviterId = info?.inviterId == null ? undefined : id(info.inviterId);
      active = {
        roomId,
        inviterId: (active?.roomId === roomId ? active.inviterId : undefined) ?? inviterId,
      };
      return { room: active, users: info?.roomUsers ?? [] };
    },
    async create() {
      if (active) throw new Error("请先退出当前房间");
      const inviterId = requireAccount().id;
      const { data } = await eapi<RoomResponse>(`${path}/room/create`, { refer: "songplay_more" });
      active = { roomId: roomID(data?.roomInfo?.roomId), inviterId };
      return active;
    },
    async join(room: unknown, inviter: unknown) {
      if (active) throw new Error("请先退出当前房间");
      const roomId = roomID(room);
      const inviterId = id(inviter);
      await eapi(`${path}/play/invitation/accept`, { roomId, inviterId, refer: "inbox_invite" });
      active = { roomId, inviterId };
      return active;
    },
    async check() {
      await eapi(`${path}/room/check`, { roomId: currentRoom() });
    },
    async end() {
      const { data } = await eapi<{ data?: { success?: boolean } }>(`${path}/end/v2`, {
        roomId: currentRoom(),
      });
      if (!data?.success) throw new Error("网易云未确认房间已结束，请刷新房间状态");
      active = undefined;
    },
    async queue() {
      const { data } = await eapi<{ data?: { playlist?: { displayList?: { result?: ID[] } } } }>(
        `${path}/sync/playlist/get`,
        { roomId: currentRoom() },
      );
      const ids = data?.playlist?.displayList?.result ?? [];
      if (!Array.isArray(ids)) throw new Error("共享歌单格式无效");
      return { name: "房间歌单", tracks: await details(ids) };
    },
    async publish(value: unknown) {
      const roomId = currentRoom();
      const userId = requireAccount().id;
      const playlist = await playlistRaw(id(value));
      const ids = (playlist.trackIds?.length ? playlist.trackIds : (playlist.tracks ?? [])).map(
        (track) => id(track.id),
      );
      const tracks = await details(ids);
      await eapi(`${path}/sync/list/command/report`, {
        roomId,
        playlistParam: JSON.stringify({
          commandType: "REPLACE",
          version: [{ userId, version: ++sequence }],
          anchorSongId: "",
          anchorPosition: -1,
          displayList: ids,
          randomList: ids,
        }),
      });
      return { name: playlist.name, tracks };
    },
    async playback(payload: Record<string, unknown>, heartbeat: boolean) {
      const roomId = currentRoom();
      const songId = id(payload.songId);
      const { progress, playStatus, commandType } = payload;
      if (typeof progress !== "number" || !Number.isSafeInteger(progress) || progress < 0)
        throw new Error("播放进度无效");
      if (playStatus !== "PLAY" && playStatus !== "PAUSE") throw new Error("播放状态无效");
      if (heartbeat) {
        await eapi(`${path}/heartbeat`, { roomId, songId, progress, playStatus });
        return;
      }
      if (!["GOTO", "PLAY", "PAUSE", "seek"].includes(String(commandType)))
        throw new Error("播放命令无效");
      const formerSongId = payload.formerSongId == null ? "-1" : id(payload.formerSongId);
      await eapi(`${path}/play/command/report`, {
        roomId,
        commandInfo: JSON.stringify({
          commandType,
          progress,
          playStatus,
          formerSongId,
          targetSongId: songId,
          clientSeq: ++sequence,
        }),
      });
    },
  };
}
