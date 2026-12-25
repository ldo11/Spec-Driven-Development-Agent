# Spec-Driven Development Agent (`sdd`)

[![CI](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> English: [README.md](README.md)

**Spec-Driven Development Agent (`sdd`)** là công cụ CLI và thư viện lõi TypeScript (Node.js 22+) chạy trực tiếp trong kho mã nguồn đích, dẫn dắt ý tưởng sản phẩm qua **quy trình phát triển phần mềm 8 giai đoạn** có kiểm toán, 4 cổng phê duyệt con người (Human Gates), đồ thị mã nguồn TypeScript AST, kiểm tra 100% V8 diff-coverage chống gian lận test, và tích hợp nguyên bản với [`Quality-app-skill`](https://github.com/ldo11/Quality-app-skill).

---

## Quy trình 8 giai đoạn & 4 cổng phê duyệt

| Giai đoạn | Vai trò | Sản phẩm đầu ra chính | Cổng kiểm soát |
| --- | --- | --- | --- |
| **1** | Tiếp nhận & Làm rõ | `.spec/intake.json` (ca sử dụng `UC-*`, làm rõ điểm mơ hồ `AMB-*`, xác nhận) | — |
| **2** | Product Owner | `quality/requirements.json`, `quality/quality-gates.json`, `.spec/freeze.json` | **Gate (a)** Sau khi đóng băng yêu cầu |
| **3** | Kiến trúc sư & DBA | `.spec/architecture.json`, `.spec/db-design.json`, `.spec/code-graph.json`, `.spec/tasks.json` | — |
| **4** | Senior QA Rà soát | `quality/test-cases.json` (thiết kế ISTQB trước khi code), `.spec/qa-review.json` | **Gate (b)** Sau thiết kế & QA rà soát |
| **5** | Senior Dev | Triển khai từng tác vụ (<=6 tệp/task, lát cắt ngữ cảnh 1-hop) + 100% V8 diff coverage + AST anti-gaming | — |
| **6** | QA Tự động hóa | Kiểm thử tự động theo tác vụ, `quality/results/junit.xml`, `quality/traceability-matrix.html` | — |
| **7** | Release Manager | Mẫu GitHub Actions Neon PR branch + Azure OIDC, kế hoạch PR (`per-milestone` / `per-task`), tự sửa CI <=3 lần | **Gate (c)** Trước khi gộp vào `main` |
| **8** | QA Kiểm thử E2E | Báo cáo E2E trên môi trường staging (`quality/results/e2e-junit.xml`), `.spec/release-report.json` | **Gate (d)** Trước khi triển khai Prod |

---

## Điểm nổi bật

- **Chế độ Offline Tất định Không Cần API Key**: Tích hợp sẵn `mock` provider theo từng vai trò giúp CI, bộ kiểm định 7 kịch bản và bản demo dogfooding 8 giai đoạn **"Team Bookmark Vault"** chạy hoàn toàn offline, không tốn chi phí.
- **Đa nhà cung cấp BYO-Key & Định tuyến theo vai trò**: Hỗ trợ **OpenAI**, **Anthropic**, **Gemini** và **Ollama** qua `fetch` gọn nhẹ; cấu hình model riêng cho từng vai trò trong `.spec/config.json` (chỉ lưu tên biến môi trường, tuyệt đối chặn lưu khóa API thô), hỗ trợ định tuyến chéo nhà cung cấp ở Phase 4 để tránh điểm mù tương quan.
- **Tái sử dụng nguyên bản `Quality-app-skill`**: Đóng gói sẵn bản `ldo11/Quality-app-skill` `v1.1.1` kèm kiểm tra toàn vẹn SHA-256 (`sdd vendor check [--remote]`); tự động ưu tiên `.agents/skills/quality-app/` nếu kho đích đã cài đặt. Giữ `quality/*.json` thuần khiết 100% theo schema `"additionalProperties": false`.
- **An toàn Chi phí, Vòng lặp & Chống gian lận**:
  - Xác thực đóng băng yêu cầu bằng SHA-256 (`sdd doctor`) và quản lý thay đổi có phân tích tác động lan truyền (`sdd change`).
  - Chặn mặc định migration SQL phá hủy (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`) trừ khi bật tường minh `--allow-destructive-migration` kèm `--confirm-backup`.
  - Bộ kiểm tra AST `testLinter` chặn `.only`/`.skip`/`.todo`, test không có lệnh assert, assert hiển nhiên (`expect(true).toBe(true)`) và chú thích `v8/c8/istanbul ignore` chưa được duyệt.
  - Giới hạn cứng token/USD theo giai đoạn và toàn lần chạy (`BudgetLedger`), cùng trần số vòng tự sửa (3 vòng làm rõ, 3 vòng QA, 3 vòng sửa CI, 2 vòng lỗi staging) tự động dừng an toàn về `WAITING_FOR_HUMAN`.

---

## Chạy nhanh bản Demo Dogfooding 8 giai đoạn

Yêu cầu: **Node.js >= 22** và **Python >= 3.10** (chỉ dùng thư viện chuẩn cho `quality.py`).

```bash
git clone https://github.com/ldo11/Spec-Driven-Development-Agent.git
cd Spec-Driven-Development-Agent
npm ci
npm run build

# 1. Chạy trọn vẹn demo 8 giai đoạn "Team Bookmark Vault" bằng mock provider (không cần API key)
npm run demo -- --out ./examples/team-bookmark-vault-vi --lang vi

# Kiểm tra trạng thái và chẩn đoán tính toàn vẹn
npx sdd status --root ./examples/team-bookmark-vault-vi --lang vi
npx sdd doctor --root ./examples/team-bookmark-vault-vi --lang vi

# 2. Chạy bộ kiểm định 7 kịch bản offline
npm run eval
```

Xem thêm bộ kết quả mẫu đã tạo sẵn tại [`examples/team-bookmark-vault/`](examples/team-bookmark-vault/).

---

## Tài liệu chi tiết

- [Tổng quan kiến trúc & Lớp bảo vệ](docs/architecture.md)
- [Hướng dẫn CLI, Nhà cung cấp AI & Reference Adapter](docs/cli-guide.md)
- [Lịch sử phiên bản (Changelog)](CHANGELOG.md)

## Giấy phép

MIT © Luat Do (`ldo11`)
