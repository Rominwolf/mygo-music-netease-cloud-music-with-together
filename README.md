# NetEase Cloud Music for MyGo Music with Music Together

A NetEase Cloud Music plugin for [MyGo Music](https://github.com/egoist/mygo-music) with a local Listen Together player.

## Install

[Install in MyGo Music](mygo-music://install-plugin?repo=Rominwolf/mygo-music-netease-cloud-music-with-together), or add this repository in **Settings > Plugins > +**:

```text
https://github.com/Rominwolf/mygo-music-netease-cloud-music-with-together.git
```

Use the plugin ZIP attached to a release for manual installation, not GitHub's source ZIP. The minimum supported MyGo Music version is listed in [`plugin.json`](plugin.json) as `minAppVersion`.

## Use

- **Sign in:** scan the QR code with the NetEase Cloud Music app. If needed, set **Sign-in Method** to `web` for website sign-in.
- **Browse and play:** search, playlists, albums, artists, charts, podcasts, lyrics and comments. Signing in adds your library, daily recommendations, likes, playlist editing, Personal FM and Heart Mode.
- **Quality:** leave **Quality Override** empty to follow the player, or choose `standard`, `higher`, `exhigh`, `lossless` or `hires`.
- **Language:** follows MyGo Music's English or Simplified Chinese setting.

Subscription, purchase and regional restrictions still apply. Trial previews are not played as full songs. Liked songs are managed with song hearts, not playlist editing. Video playback and FM dislike/trash actions are not supported.

Sessions are stored **unencrypted** in the host's plugin data files, not the system keychain. NetEase requests send session cookies only to `music.163.com` and `interfacepc.music.163.com`.

## 一起听主机模式

1. 安装 Node.js 22，确认 `node` 在 MyGo Music 可见的 `PATH` 中。安装插件 ZIP 并在 MyGo 的插件设置中允许它启动 `node`。
2. 登录网易云音乐。在 MyGo 侧栏选择「一起听」，再点击「打开一起听播放器」。浏览器会打开本机播放器，使用当前 MyGo 网易云账号。
3. 创建房间并复制邀请链接，或输入房间 ID 和邀请者 ID 加入现有房间。点击「刷新房间与歌单」获取在线成员和共享歌单。
4. 输入网易云歌单 ID 并点击「共享歌单」，再点选歌曲。用浏览器里的播放器播放、暂停或拖动进度。播放器会向网易云上报这些操作，并每隔约 10 秒上报当前歌曲状态。完成后点击「结束房间」。

浏览器负责主机播放。受网易云订阅、付费和地区限制的歌曲仍可能无法播放。运行期间请保持 MyGo Music 和浏览器播放器打开。插件将登录信息通过子进程的标准输入传给本机播放器，播放器仅监听 `127.0.0.1`，登录信息保留在进程内存中。

## Development

The build produces the standalone MyGo plugin module, the separate Node.js player and its browser assets, the manifest and locale files.

```sh
pnpm install --frozen-lockfile
pnpm check
```

Install `dist/plugin/` locally, or use the verified ZIP in `dist/release/`.

To prepare a release, run `pnpm version:set <version>`, commit and push the changes, then run **Actions > Draft Release > Run workflow** on `main`. The workflow creates a draft with the installation ZIP and checksum; review it and publish manually. It never publishes automatically.

## License

[AGPL-3.0-or-later](LICENSE). Not affiliated with or endorsed by NetEase. This plugin uses private APIs that may change without notice.
