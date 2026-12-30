# Windows 数据布局与普通办公C盘体检参考

分析 Windows 扫描结果时读这份文档，用普通上班族看得懂的分类标注目录用途与风险。

## 多盘符原则

Windows 常有 C 盘、D 盘等多个盘符。系统盘总览展示全盘情况，**清理分析优先聚焦 C 盘**（系统缓存、微信默认接收目录、桌面与下载几乎都在 C 盘）。D 盘 / E 盘通常是用户自存的工作资料、照片或软件安装目录，一般归 **🟡 需您判断**，不要主动建议一键删除整个资料文件夹。

## 普通办公电脑 C 盘高频大头目录

| 目录位置 | 里面通常是什么 | 分级与建议 |
|---|---|---|
| `Documents\WeChat Files`（微信） | 多年群聊缓存、原图、收发的大视频与安装包 | **🟡 强烈建议先看**<br>别整文件夹手删！打开电脑端微信 → 设置 → 文件管理/存储空间管理，清理聊天缓存或把存储目录改到 D 盘 |
| `Documents\WXWork` / `Tencent Files` / `DingTalk` | 企业微信、QQ、钉钉接收的工作文件与视频 | **🟡 需人工核对**<br>优先去软件内置「清理缓存/迁移文件位置」功能操作 |
| `%USERPROFILE%\Downloads`（下载） | 以前下载过一遍就再没用过的 `.exe` / `.msi` / `.zip` 安装包、重复 PDF | 安转包残留标 **🟢**；工作文档标 **🟡** |
| `%USERPROFILE%\Desktop`（桌面） | 长期顺手放桌面的压缩包、录屏大视频、截图 | **🟡 提示归档**（建议联动 `file-organizer` 按月收纳，顺便把大视频挪去 D 盘） |
| `%LOCALAPPDATA%\Temp`、`%TEMP%` | 软件安装和运行留下的临时碎片（避开当天正在锁定的文件） | **🟢 可安全清理** |
| Edge / Chrome `User Data\*\Cache`、`Code Cache` | 网页图片与脚本缓存（删了不影响收藏夹和登录态，关闭浏览器后清） | **🟢 可安全清理** |
| `C:\$Recycle.Bin`（回收站） | 以前点过删除但还没清空回收站的文件 | **🟡 提醒用户**：确认没有误删后，桌面右键「清空回收站」即可立即释放 |
| `C:\Program Files`、`Program Files (x86)` | 已安装软件本体 | **🔴 不手删目录**：建议在「Windows 设置 → 应用 → 已安装的应用」正规卸载 |
| `%USERPROFILE%\.cache`、`.npm`、`.gradle`、`pip\Cache` 等 | 开发环境缓存（仅安装过开发工具的电脑有） | **🟢 可再生缓存** |

## 系统级禁区（绝不标 🟢，绝不用脚本删）

- `C:\Windows\WinSxS`：Windows 系统核心组件库，**绝对不能手动删文件夹**；只可在需要时通过系统命令 `Dism.exe /online /Cleanup-Image /StartComponentCleanup` 温和清理旧版本补丁。
- `C:\hiberfil.sys`（休眠文件）、`C:\pagefile.sys`（虚拟内存）：系统占用文件，绝不手删；若台式机/无需休眠，可提供管理员终端关闭命令 `powercfg -h off` 供用户自行判断。
- `C:\Windows\SoftwareDistribution\Download`：Windows 更新安装包缓存，**不手删**，建议用 Windows 自带 `cleanmgr`（磁盘清理 → 清理系统文件 → Windows 更新清理）。
- **Buddy 自身工作区与隐私数据库**：`%APPDATA%\Buddy` 及其子目录严禁列为可清理目录。

## 内核只读边界与可逆回收站脚本

Windows 下 Buddy 通过操作系统内核级写隔离沙箱保护工作区外所有目录，执行体仅可只读扫描，不能直接删改 C 盘或用户目录中的文件。当用户明确点名需要清理 🟢 绿灯安全目录时，可用 `scripts/safe_trash_win.py --dry-run` 校验路径不落入驱动器根目录、Windows 系统目录、Program Files、符号链接/Junction 联接点或常见密钥目录，随后导出可读的 PowerShell 可逆回收站脚本到 `./output/` 交由用户在本地终端复核执行。
