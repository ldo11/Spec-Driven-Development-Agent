import type { PhaseNumber, SupportedLanguage } from "./types.js";

export const PHASE_LABELS: Record<SupportedLanguage, Record<PhaseNumber, string>> = {
  en: {
    1: "Intake & Clarification",
    2: "Product Owner Requirements",
    3: "Architect & DBA Design",
    4: "Senior QA Design & Requirement Review",
    5: "Senior Dev Task Implementation",
    6: "QA Automation & Traceability",
    7: "Release Manager CI/CD",
    8: "QA Deployed E2E Verification"
  },
  vi: {
    1: "Tiếp nhận & Làm rõ yêu cầu",
    2: "Product Owner Chuẩn hóa yêu cầu",
    3: "Kiến trúc sư & DBA Thiết kế",
    4: "Senior QA Rà soát thiết kế & yêu cầu",
    5: "Senior Dev Triển khai từng tác vụ",
    6: "QA Tự động hóa & Ma trận truy vết",
    7: "Release Manager CI/CD & PR",
    8: "QA Kiểm thử E2E trên môi trường triển khai"
  }
};

const MESSAGES = {
  en: {
    initSuccess: "Initialized Spec-Driven Development workspace",
    alreadyInit: "Workspace already initialized (idempotent check passed)",
    statusHeader: "SDD Workspace Status",
    doctorPass: "Doctor checks passed: workspace is healthy",
    doctorFail: "Doctor detected workspace drift or missing files",
    gateApproved: "Approved human gate",
    unknownCommand: "Unknown command",
    helpText: [
      "Usage: sdd <command> [options]",
      "Commands:",
      "  init [--project <name>] [--lang en|vi] [--pr-strategy per-milestone|per-task]",
      "  intake --idea <text> [--answers '<json>']     Phase 1: Intake & Clarification",
      "  po                                            Phase 2: Product Owner Requirements",
      "  freeze [--by <actor>] [--note <text>]         Gate (a): Freeze requirements SHA-256",
      "  change --req <REQ-ID> --summary <text>        Post-freeze requirement change & impact",
      "  design [--allow-destructive-migration]        Phase 3: Architect & DBA Design + DAG",
      "  qa-review                                     Phase 4: Isolated Senior QA Review",
      "  implement [--commit]                          Phase 5: Senior Dev + 100% Diff Coverage",
      "  qa-auto                                       Phase 6: QA Automation & Traceability HTML",
      "  release [--staging-url <url>]                 Phase 7: Release Manager & CI Templates",
      "  e2e                                           Phase 8: QA Deployed Staging E2E",
      "  gate approve <a|b|c|d> [--by <actor>]         Approve a human gate",
      "  demo [--out <dir>] [--lang en|vi]             Run 8-phase Team Bookmark Vault demo",
      "  eval [--smoke]                                Run 7-scenario offline eval (or live smoke)",
      "  vendor check [--remote]                       Verify Quality-app-skill bundle integrity",
      "  status | doctor | help | --version            Workspace inspection & diagnostics"
    ].join("\n")
  },
  vi: {
    initSuccess: "Đã khởi tạo không gian làm việc Spec-Driven Development",
    alreadyInit: "Không gian làm việc đã được khởi tạo (kiểm tra idempotent hoàn tất)",
    statusHeader: "Trạng thái không gian làm việc SDD",
    doctorPass: "Kiểm tra Doctor hoàn tất: không gian làm việc hợp lệ",
    doctorFail: "Doctor phát hiện sai lệch trạng thái hoặc thiếu tệp",
    gateApproved: "Đã phê duyệt cổng kiểm soát con người",
    unknownCommand: "Lệnh không hợp lệ",
    helpText: [
      "Cách dùng: sdd <lệnh> [tùy chọn]",
      "Các lệnh:",
      "  init [--project <tên>] [--lang en|vi] [--pr-strategy per-milestone|per-task]",
      "  intake --idea <mô_tả> [--answers '<json>']    Phase 1: Tiếp nhận & làm rõ yêu cầu",
      "  po                                            Phase 2: Product Owner chuẩn hóa REQ",
      "  freeze [--by <người>] [--note <ghi_chú>]      Gate (a): Đóng băng yêu cầu SHA-256",
      "  change --req <REQ-ID> --summary <tóm_tắt>     Quản lý thay đổi & phân tích tác động",
      "  design [--allow-destructive-migration]        Phase 3: Thiết kế kiến trúc, DB & DAG",
      "  qa-review                                     Phase 4: Senior QA rà soát độc lập",
      "  implement [--commit]                          Phase 5: Senior Dev + 100% Diff Coverage",
      "  qa-auto                                       Phase 6: QA Tự động & Ma trận truy vết",
      "  release [--staging-url <url>]                 Phase 7: Release Manager & mẫu CI/CD",
      "  e2e                                           Phase 8: QA Kiểm thử E2E trên staging",
      "  gate approve <a|b|c|d> [--by <người>]         Phê duyệt cổng kiểm soát con người",
      "  demo [--out <thư_mục>] [--lang en|vi]         Chạy demo 8 giai đoạn Team Bookmark Vault",
      "  eval [--smoke]                                Chạy 7 kịch bản kiểm định (hoặc smoke thật)",
      "  vendor check [--remote]                       Kiểm tra tính toàn vẹn Quality-app-skill",
      "  status | doctor | help | --version            Trạng thái & chẩn đoán không gian làm việc"
    ].join("\n")
  }
} as const;

export type MessageKey = keyof (typeof MESSAGES)["en"];

export function t(lang: SupportedLanguage, key: MessageKey): string {
  return MESSAGES[lang][key];
}
