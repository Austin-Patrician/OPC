---
name: receipt-expense
title: 发票与报销单整理
summary: 批量识别电子发票 PDF 与消费小票截图，自动查重核验并生成带公式的规范报销 Excel 明细表。
category: work
description: >
  Extract invoice and receipt fields from images or PDFs using local OCR/PDF tools, detect
  duplicates or anomalies, categorize expenses, and generate formula-ready reimbursement Excel sheets.
  当用户上传发票、打车行程单、餐饮/酒店小票图片或 PDF 并要求统计花费或整理报销单时使用。
license: Apache-2.0
---

# 发票与报销单整理

把零散的发票 PDF、行程单与小票截图，整理为清晰准确、可直接用于财务报销或个人记账的结构化表格。

## 执行流程

1. **批量提取原始信息**：
   - 图片类（PNG/JPG/截图）：调用本地 OCR 工具提取文字。
   - PDF 类电子发票/行程单：优先提取文本层（避免图像失真），扫描件 PDF 再走 OCR。
2. **标准化关键字段**：逐张抽取并核对：
   - 消费/开票日期（统一 `YYYY-MM-DD`）
   - 费用分类（差旅交通 / 住宿 / 餐饮 / 办公采购 / 通讯服务 / 其他）
   - 商户/销售方名称
   - 金额（不含税金额、税额、**价税合计**；验证 `不含税 + 税额 ≈ 价税合计`）
   - 发票号码 / 代码（或小票单号）与原始文件名
3. **自动稽核与异常提醒**：
   - **查重**：相同发票号，或同日同商户同金额的疑似重复单据，单独高亮提醒。
   - **异常项**：识别模糊导致金额不确定、缺少抬头、非报销常见品类（如烟酒/个人日用）时，显式标出「需人工核对」，**严禁猜测看不清的数字**。
4. **交付物生成**：
   - 在对话中先给分类汇总表与总金额、异常提醒清单；
   - 默认协同 `office-excel` 生成规范的 `.xlsx` 报销明细表（含明细 Sheet + 分类汇总 Sheet + `SUM`/`SUMIF` 动态公式，确保公式正确重算），把文件路径交付给用户下载。
