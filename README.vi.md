# Spec-Driven Development Agent (`sdd`)

[![CI](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml/badge.svg)](https://github.com/ldo11/Spec-Driven-Development-Agent/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> English: [README.md](README.md)

**Spec-Driven Development Agent (`sdd`)** là công cụ CLI và thư viện lõi TypeScript (Node.js 22+) chạy trực tiếp trong kho mã nguồn đích, dẫn dắt ý tưởng sản phẩm qua **quy trình kỹ thuật phần mềm 8 giai đoạn** có kiểm toán, cổng phê duyệt con người (Human Gates), đồ thị mã nguồn AST, kiểm tra độ phủ chống gian lận test, và tích hợp trực tiếp với [`Quality-app-skill`](https://github.com/ldo11/Quality-app-skill).

## Quy trình 8 giai đoạn & 4 cổng phê duyệt

| Giai đoạn | Vai trò | Sản phẩm đầu ra chính | Cổng kiểm soát |
| --- | --- | --- | --- |
| **1** | Tiếp nhận & Làm rõ | `.spec/intake.json` (ca sử dụng, làm rõ điểm mơ hồ, xác nhận) | — |
| **2** | Product Owner | `quality/requirements.json`, `quality/quality-gates.json`, `.spec/freeze.json` | **Gate (a)** Sau khi đóng băng yêu cầu |
| **3** | Kiến trúc sư & DBA | `.spec/architecture.json`, `.spec/db-design.json`, `.spec/code-graph.json`, `.spec/tasks.json` | — |
| **4** | Senior QA Rà soát | `quality/test-cases.json` (thiết kế ISTQB trước khi code), `.spec/qa-review.json` | **Gate (b)** Sau thiết kế & QA rà soát |
| **5** | Senior Dev | Triển khai từng tác vụ + 100% V8 diff coverage + AST anti-gaming | — |
| **6** | QA Tự động hóa | Kiểm thử tự động theo tác vụ, JUnit XML, `quality/traceability-matrix.html` | — |
| **7** | Release Manager | Mẫu GitHub Actions CI/CD, chiến lược PR (`per-milestone` / `per-task`), tự sửa CI có giới hạn | **Gate (c)** Trước khi gộp vào `main` |
| **8** | QA Kiểm thử E2E | Báo cáo kiểm thử E2E trên môi trường staging, sẵn sàng lên production | **Gate (d)** Trước khi triển khai Prod |

## Nguyên tắc cốt lõi

- **Chạy Offline với Mock Provider + Đa nhà cung cấp BYO-Key**: Tích hợp sẵn `mock` provider tất định giúp CI và bản demo 8 giai đoạn chạy hoàn toàn không cần khóa API hay chi phí; hỗ trợ OpenAI, Anthropic, Gemini và Ollama qua khóa API biến môi trường.
- **Tương thích tuyệt đối `Quality-app-skill`**: Giữ nguyên chuẩn schema `"additionalProperties": false` trong `quality/*.json`; toàn bộ trạng thái mở rộng của SDD nằm tách biệt tại `.spec/`.
- **An toàn chi phí, vòng lặp & bảo mật**: Giới hạn cứng token/USD cho từng giai đoạn và toàn lần chạy, giới hạn số vòng tự sửa (chuyển về `WAITING_FOR_HUMAN` khi vượt ngưỡng), tự động ẩn khóa bí mật, chống prompt injection và chặn mặc định migration phá hủy dữ liệu (`DROP TABLE` / `DROP COLUMN`).
- **Song ngữ Anh / Việt**: Hỗ trợ đầy đủ `--lang en` và `--lang vi`.

## Bắt đầu nhanh

```bash
npm install
npm run build

# Khởi tạo .spec/ và quality/ trong thư mục dự án
npx sdd init --project "Du An Cua Toi" --lang vi

# Kiểm tra trạng thái hoặc chẩn đoán tính toàn vẹn
npx sdd status --lang vi
npx sdd doctor --lang vi
```

## Tài liệu kiến trúc

Xem thêm [docs/architecture.md](docs/architecture.md) để nắm chi tiết cấu trúc `.spec/`, phân tách `quality/`, và các lớp bảo vệ an toàn.

## Giấy phép

MIT © Luat Do (`ldo11`)
