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
      "  init [--project <name>] [--lang en|vi] [--root <dir>]   Initialize .spec/ and quality/",
      "  status [--lang en|vi] [--root <dir>]                    Show phase & gate status",
      "  doctor [--lang en|vi] [--root <dir>]                    Verify .spec/ state & drift checks",
      "  gate approve <a|b|c|d> [--by <actor>] [--note <text>]   Approve a human gate",
      "  help                                                    Show usage information"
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
      "  init [--project <tên>] [--lang en|vi] [--root <thư_mục>] Khởi tạo .spec/ và quality/",
      "  status [--lang en|vi] [--root <thư_mục>]                 Xem trạng thái giai đoạn & cổng",
      "  doctor [--lang en|vi] [--root <thư_mục>]                 Kiểm tra tính toàn vẹn .spec/",
      "  gate approve <a|b|c|d> [--by <người>] [--note <ghi_chú>] Phê duyệt cổng kiểm soát",
      "  help                                                     Hiển thị hướng dẫn"
    ].join("\n")
  }
} as const;

export type MessageKey = keyof (typeof MESSAGES)["en"];

export function t(lang: SupportedLanguage, key: MessageKey): string {
  return MESSAGES[lang][key];
}
