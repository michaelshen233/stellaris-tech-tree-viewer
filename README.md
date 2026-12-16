# 群星科技树查看器 / Stellaris Tech Tree Viewer

[简体中文](#简体中文) · [English](#english)

## 简体中文

Windows 本地查看器。读取你电脑上的《群星》与启动器启用的模组。搜索科技，查看前置关系，点开建筑、传统、舰船部件或巨构的解锁卡片看详情；收起卡片后仍显示图标。

### 下载和使用

1. [下载 Windows x64 便携版（ZIP）](https://github.com/michaelshen233/stellaris-tech-tree-viewer/releases/latest/download/Stellaris-Tech-Tree-Viewer-Windows-x64.zip)。不要选 GitHub 自动生成的 Source code ZIP。
2. 解压整个目录，双击 `Stellaris Tech Tree Viewer.exe`。不要把 EXE 单独移走。需要 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。
3. 在「启动器启用模组」和「仅游戏文件」之间切换，用「重新读取」刷新数据。可用名称或脚本 ID 搜索。

### 文件从哪里读

- 游戏文件：检查 Steam 注册路径和游戏库。游戏目录应包含 `common/technology`。
- 模组：读取启动器写入的 `dlc_load.json`，再读取其中启用的模组目录或压缩包。刚切换的播放集如果尚未写入该文件，查看器不会提前看到它。展开「查看读取位置与模组顺序」可核对来源。
- 找不到时：把 EXE 旁的 `paths.example.json` 复制为 `paths.local.json`，按需填写 `gameDir`、`userDir`、`steamDir` 的绝对路径。JSON 中可用正斜杠。 `userDir` 指含有 `dlc_load.json` 的目录。环境变量 `STELLARIS_GAME_DIR`、`STELLARIS_USER_DIR`、`STEAM_DIR` 优先。
- 查看器不读存档、不改游戏或启动器设置，也不上传游戏数据。路径只在本机界面显示；分享截图前请遮住它们。

查看器显示能从脚本解析到的资料，不判断当前帝国是否满足条件、是否拥有 DLC，也不保证复现所有复杂脚本或模组冲突。兼容性反馈请写查看器/游戏版本、读取模式、科技或解锁 ID、预期和实际结果，以及相关模组及其顺序。目录问题只写目录类别和脱敏报错，不要附完整路径、用户名、存档或原始日志。

## English

A local Windows viewer for the Stellaris technology tree. It reads your installed game and launcher-enabled mods. Search for a technology, follow its prerequisites, and expand unlock cards for buildings, traditions, ship components or megastructures. Collapsed cards keep their icons.

### Download and run

1. [Download the Windows x64 portable ZIP](https://github.com/michaelshen233/stellaris-tech-tree-viewer/releases/latest/download/Stellaris-Tech-Tree-Viewer-Windows-x64.zip), not GitHub’s automatic source ZIP.
2. Extract the entire folder and double-click `Stellaris Tech Tree Viewer.exe`. Keep the files together. [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) is required.
3. Switch between launcher-enabled mods and base game files. Use Reload to reread the files. Search by name or script ID. The current app UI is primarily Simplified Chinese.

### Where it reads

- Game rules: the viewer checks Steam’s registered installation and libraries. The game folder must contain `common/technology`.
- Mods: it reads the launcher’s `dlc_load.json`, then follows enabled mod descriptors to folders or archives. A playset change is not visible until the launcher writes that file. Expand the source panel to see the folders and mod order.
- Manual paths: copy `paths.example.json` next to the EXE as `paths.local.json`. Set absolute `gameDir`, `userDir` or `steamDir` paths as needed. Use forward slashes in JSON. `userDir` contains `dlc_load.json`. Environment variables `STELLARIS_GAME_DIR`, `STELLARIS_USER_DIR` and `STEAM_DIR` take priority.
- The viewer does not read saves, change game or launcher settings, or upload game data. Paths appear in the local UI; redact them before sharing a screenshot.

The viewer shows what it can parse from the rules. It does not check DLC ownership or empire eligibility, and complex scripts or conflicting mods may differ from the game. When reporting an issue, include both versions, source mode, relevant tech or unlock ID, expected and actual results, and mod names/IDs in load order. For folder problems, include the folder category and redacted error only. Do not attach full paths, account names, saves or raw logs.

## 从源码运行 / Build from source

需 x64 Node.js 22.13+ 和 Windows 的 .NET Framework 编译器。 / Requires x64 Node.js 22.13+ and the Windows .NET Framework compiler.

```powershell
node --test tests/*.test.mjs
powershell -NoProfile -File desktop/build.ps1
```

输出 / Output: `dist/Stellaris Tech Tree Viewer/`.  
浏览器开发模式 / Browser development mode: `Start Tech Tree.cmd` on Windows or `node server.mjs` and open the printed loopback URL.

## 许可与声明 / License and notice

本仓库不附带《群星》或创意工坊内容。游戏与模组素材由各自权利人所有。本项目与 Paradox Interactive 无关联。项目源码暂未授予开源许可；发行包内的第三方依赖按照各自随附的许可与声明分发。

No Stellaris or Workshop content is included. Game and mod content belongs to its respective rights holders. Not affiliated with Paradox Interactive. No open-source license is granted for the project code at this time; bundled third-party dependencies are distributed under their included licenses and notices.
