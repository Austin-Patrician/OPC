---
name: photo-privacy-helper
title: 证件加水印与图片本地压缩
summary: 照片不出电脑，纯本地给身份证/执照添加防盗斜向水印、将报名照片精准压缩到指定 KB 以内、或合并正反面拼图。
category: lifestyle
description: >
  Offline-only image privacy and sizing utility for everyday office tasks. Adds diagonal anti-theft
  Chinese watermarks to ID/license photos, compresses images under strict KB/resolution limits for
  registration portals, and stitches front/back photos locally without uploading to third-party sites.
  当用户说“给身份证加水印”“身份证复印件标注仅供XX使用”“把照片压缩到200KB以内”“把正反面拼成一张图”“转成JPG格式”时使用。
license: MIT
---

# 证件加水印与图片本地压缩（`photo-privacy-helper`）

解决普通人办租房、开户、报名考试、政务申报时最头疼的两个需求：**① 不敢把身份证、营业执照上传陌生免费网站**；**② 网站卡死“必须是 JPG、不超过 200KB / 正反面合在一张图”**。所有操作 100% 在本地沙箱工作区 `./output/` 完成，原图完好保留，绝不上传任何外网。

## 运行环境说明

- 优先调用 Buddy 内置办公环境里的 Python（`$OPC_OFFICE_PYTHON`，自带 `Pillow`），能够直接绘制高精度中文斜向平铺水印、保留手机拍照方向（EXIF 自动纠偏）并二分法精确压缩至目标 KB。
- 若 `$OPC_OFFICE_PYTHON` 尚未初始化：
  - **格式转换 / 压缩 / 缩放**：在 macOS 上会自动降级调用系统自带 `sips` 完成无三方依赖压缩；在 Windows 上可用系统 `.NET System.Drawing` 或提示安装；
  - **中文防盗水印 / 正反面拼图**：若当前机器既无 `Pillow`（也未初始化 Windows 系统绘制），请直接礼貌提示用户到 Buddy **「设置 → 技能与工具 → 办公文档套件」一键初始化**后立即可用。

## 核心子命令（`scripts/photo_tool.py`）

> 将输出始终写到工作区相对路径 `./output/`，Buddy 会自动呈现在聊天文件卡片（手机与桌面端都可直接查看和保存）。

### 1. 身份证 / 证件照添加防盗斜向水印

```bash
mkdir -p ./output
"${OPC_OFFICE_PYTHON:-python3}" "${SKILL_DIR}/scripts/photo_tool.py" watermark \
  --input "./inputs/idcard.jpg" \
  --output "./output/idcard_watermarked.jpg" \
  --text "仅供办理租房合同备案使用 他用无效"
```

- 默认效果：半透明斜向 30° 均匀平铺水印 + 自适应字号（不遮死关键姓名号码、又防止裁剪掉水印复用）。支持 `--opacity 90`（0–255）、`--color "#1E3A8A"` 或 `"gray"`、`--max-side 1800`。

### 2. 精准压缩图片到目标大小以内（如政务网站限制 200KB）

```bash
mkdir -p ./output
"${OPC_OFFICE_PYTHON:-python3}" "${SKILL_DIR}/scripts/photo_tool.py" compress \
  --input "./inputs/photo.png" \
  --output "./output/photo_under_200kb.jpg" \
  --max-kb 200 \
  --max-side 1600
```

- 自动处理透明背景（转白底 JPG）、自动修正手机竖屏 EXIF 方向，并用二分法寻找满足 `<= max-kb` 的**最高画质**。

### 3. 正反面 / 多张证照拼接成一张

```bash
mkdir -p ./output
"${OPC_OFFICE_PYTHON:-python3}" "${SKILL_DIR}/scripts/photo_tool.py" stitch \
  --inputs "./inputs/front.jpg" "./inputs/back.jpg" \
  --output "./output/idcard_combined.jpg" \
  --direction vertical \
  --max-kb 500
```

- 可选同时传入 `--watermark "仅供XX办理使用"`，一步到位输出「加过防盗水印的正反面合图」。

## 隐私提醒

操作完毕回复用户时，顺手点出：
1. 生成文件体积（如 `已压至 184 KB，原图 3.2 MB`）及分辨率；
2. 明确告知“所有处理均在本机离线完成，原始证件照未上传任何外部网站”。
