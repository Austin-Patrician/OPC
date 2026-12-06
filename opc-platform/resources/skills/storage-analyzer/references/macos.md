# macOS 数据布局与空间诊断参考

分析 macOS 扫描结果时读这份文档，帮普通 Mac 办公用户看懂容量花在哪里。

## 常见占空间目录

| 目录 | 里面通常是什么 | 典型分级与建议 |
|---|---|---|
| `~/Library/Caches/*` | 浏览器（Chrome/Safari/Edge）、常用软件与下载器生成的缓存 | **🟢 可安全清理**（建议先关闭对应浏览器/软件，提供复制命令或访达路径） |
| `~/Library/Group Containers/` 与 `~/Library/Containers/` | **微信（`com.tencent.xinWeChat`）、企业微信、钉钉、飞书、B站离线缓存**等日常办公聊天数据 | **🟡 含个人重要数据**<br>千万别整目录删除！在报告里点名具体是哪个 App（例如微信聊天视频原图），建议在软件内「设置 → 存储空间」里按聊天清理 |
| `~/Library/Application Support/*` | 浏览器个人资料（书签/扩展）、飞书/办公软件本地数据 | **🟡 人工核对** |
| `~/Downloads` 与 `~/Desktop` | 装完软件忘删的 `.dmg` / `.pkg` 安装镜像、录屏 `.mov`、零散截图 | `.dmg`/`.pkg` 镜像标 **🟢**；个人文档与截图标 **🟡** |
| `~/.Trash`（废纸篓） | 删过一次但还没倒的废纸篓文件 | **🟡 提醒用户**在程序坞右键废纸篓选「清倒废纸篓」 |
| `/Applications/*.app` | 已安装的应用程序本体 | **🔴 正规卸载**：拖进废纸篓即可，不归可自动清理 |
| `~/.npm`、`~/.cache`、`Xcode/DerivedData` | 仅装过开发工具时存在 | **🟢 可再生缓存** |

## 辨认 `Containers` 里看不懂的目录

如果扫描看到 `~/Library/Containers/` 下有体积很大的英文 ID 目录，只读列出里面一层（如查看 bundle id 关键字）：
- 含 `tencent.xinWeChat` / `WeChat` → 微信 macOS 版数据
- 含 `tencent.qq` / `WeWork` → QQ / 企业微信
- 含 `alibaba.DingTalk` / `bytedance` / `lark` → 钉钉 / 飞书

## 沙箱只读说明

Buddy 在 macOS 运行于苹果原生 `seatbelt` 只读保护下（工作区外不允许工具写操作），本技能**始终不从后台删改本机目录**；会在 HTML 报告中给出一键复制的访达路径打开或清理命令（如 `open ~/Downloads` 或仅删除 `.dmg`），由用户复制或在访达中自己核对处理。

## 长期习惯建议

- macOS 报告里的 `Purgeable（可清除空间）` 属于 APFS 快照与系统调度缓存，硬盘真紧张时系统会自动释放一部分；建议同时打开「系统设置 → 通用 → 储存空间」查看自带的“文稿/iCloud/废纸篓”管理面板。
