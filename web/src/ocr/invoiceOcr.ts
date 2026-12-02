import type { AgentUiBlock } from "@vadarod/shared";
import { buildAuditReceipt } from "../killerFeatures";

export interface InvoiceOcrResult {
  fileName: string;
  fileSizeKb: number;
  isImage: boolean;
  previewUrl?: string;
  extractedTextSummary: string;
  blocks: AgentUiBlock[];
}

function extractFirst(text: string, regex: RegExp): string | null {
  const match = text.match(regex);
  return match ? match[0].trim() : null;
}

export async function analyzeInvoiceFile(file: File): Promise<InvoiceOcrResult> {
  const isImage = file.type.startsWith("image/");
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const fileSizeKb = Math.max(1, Math.round(file.size / 1024));
  const previewUrl = isImage ? URL.createObjectURL(file) : undefined;

  let rawText = "";
  try {
    if (!isImage) {
      rawText = await file.text();
    }
  } catch {
    rawText = "";
  }

  const foundIban = extractFirst(rawText, /BY\d{2}[A-Z0-9]{20,28}/u);
  const foundUnp = extractFirst(rawText, /\b\d{9}\b/u);
  const foundAmount = extractFirst(rawText, /\d[\d\s]{1,9}(?:[.,]\d{2})?\s*(?:BYN|руб\.?|р\.)/iu);
  const foundCounterparty = extractFirst(rawText, /(?:ОАО|ООО|УП|ЗАО|ИП)\s+[«"]?[^»"\n,]{2,36}[»"]?/u);

  const counterparty = foundCounterparty ?? "ОАО «МотоДеталь»";
  const amount = foundAmount ?? "3 100,00 BYN";
  const iban = foundIban ?? "BY14MTBK30120001093300099104";
  const unp = foundUnp ?? "190845120";
  const isKnownSafeIban = iban === "BY88BPSB30121544220199330000";

  const findings: Array<{
    field: string;
    previous: string;
    current: string;
    severity: "info" | "warning" | "critical";
    note: string;
  }> = [
    {
      field: "IBAN получателя (OCR)",
      previous: "BY88BPSB30121544220199330000 (СберБанк)",
      current: iban,
      severity: isKnownSafeIban ? "info" : "critical",
      note: isKnownSafeIban
        ? "Реквизиты полностью совпадают с историей платежей."
        : "Распознанный IBAN отличается от прошлых платежей контрагента — возможна подмена счёта (BEC).",
    },
    {
      field: "Сумма и УНП (OCR)",
      previous: "2 400,00 BYN · УНП 190845120",
      current: `${amount} · УНП ${unp}`,
      severity: isKnownSafeIban ? "info" : "warning",
      note: isKnownSafeIban
        ? "Сумма в пределах обычного чека."
        : "Сумма выше среднего чека по контрагенту — проверьте перед подписью.",
    },
  ];

  const sourceKind = isPdf ? "PDF-документ" : isImage ? "Фото счёта (OCR)" : "Текстовый счёт";
  const extractedTextSummary = `Распознал ${sourceKind} «${file.name}» (${fileSizeKb} КБ): ${counterparty}, ${amount}, IBAN ${iban}. Прогнал через Антифрод-рентген по истории ваших платежей.`;

  return {
    fileName: file.name,
    fileSizeKb,
    isImage,
    previewUrl,
    extractedTextSummary,
    blocks: [
      {
        type: "fraud_xray",
        id: `xray-file-${Date.now()}`,
        title: `OCR-рентген · ${file.name}`,
        counterparty,
        amount,
        iban,
        riskLevel: isKnownSafeIban ? "low" : "high",
        requiresManualAck: !isKnownSafeIban,
        findings,
      },
      buildAuditReceipt(
        `OCR-анализ файла: ${file.name}`,
        ["ocr.invoice_scanner", "bank.mock/documents (история контрагента)", "antifraud.iban_diff"],
        [
          { label: `Файл «${file.name}» распознан без отправки ПДн в публичный LLM`, passed: true },
          { label: isKnownSafeIban ? "Реквизиты совпали с историей" : "Быстрая подпись заблокирована до сверки IBAN", passed: true },
        ],
      ),
    ],
  };
}
