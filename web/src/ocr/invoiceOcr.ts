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

async function recognizeImageText(file: File): Promise<string> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("rus+eng");
  try {
    const result = await worker.recognize(file);
    return result.data?.text ?? "";
  } finally {
    await worker.terminate();
  }
}

export async function analyzeInvoiceFile(file: File): Promise<InvoiceOcrResult> {
  const isImage = file.type.startsWith("image/");
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const fileSizeKb = Math.max(1, Math.round(file.size / 1024));
  const previewUrl = isImage ? URL.createObjectURL(file) : undefined;

  let rawText = "";
  let ocrError = false;
  try {
    if (isImage) {
      rawText = await recognizeImageText(file);
    } else {
      rawText = await file.text();
    }
  } catch {
    ocrError = true;
    rawText = "";
  }

  // Normalize spaces inside potential IBANs caused by OCR spacing (e.g. "BY14 MTBK 3012 ...").
  const compactForIban = rawText.replace(/\s+/g, "");
  const foundIban = extractFirst(compactForIban, /BY\d{2}[A-Z0-9]{16,28}/u);
  const foundUnp = extractFirst(rawText, /\b\d{9}\b/u);
  const foundAmount = extractFirst(
    rawText,
    /\d[\d\s]{0,9}(?:[.,]\d{2})?\s*(?:BYN|руб\.?|р\.|бел\.?\s*руб)/iu,
  );
  const foundCounterparty = extractFirst(
    rawText,
    /(?:ОАО|ООО|УП|ЗАО|ИП|РУП)\s+[«"]?[^»"\n,]{2,40}[»"]?/u,
  );

  // Strict zero-hallucination check: if no real financial requisite is detected, say so honestly.
  if (!foundIban && !foundUnp && !foundAmount) {
    const cleanPreview = rawText.replace(/\s+/g, " ").trim().slice(0, 140);
    const reasonText = ocrError
      ? `Не удалось запустить распознавание текста для «${file.name}». Попробуйте загрузить более чёткое изображение или PDF.`
      : cleanPreview
        ? `На файле «${file.name}» (${fileSizeKb} КБ) не найдены банковские реквизиты (IBAN, УНП или сумма в BYN). Распознанный текст: «${cleanPreview}${rawText.trim().length > 140 ? "…" : ""}».`
        : `На файле «${file.name}» (${fileSizeKb} КБ) не удалось распознать текст счёта или банковские реквизиты (IBAN, УНП, сумма).`;

    return {
      fileName: file.name,
      fileSizeKb,
      isImage,
      previewUrl,
      extractedTextSummary: reasonText,
      blocks: [
        {
          type: "insight",
          title: "Реквизиты счёта не найдены",
          severity: "warning",
          body: reasonText,
          tags: ["OCR (Tesseract WASM)", "0 выдуманных реквизитов"],
        },
        buildAuditReceipt(
          `OCR-проверка файла: ${file.name}`,
          ["ocr.tesseract_wasm (локально в браузере)", "validator.requisites_presence"],
          [
            { label: "Недостающие реквизиты НЕ додуманы (честный отказ)", passed: true },
            { label: "Файл обработан локально без отправки ПДн во внешние LLM", passed: true },
          ],
        ),
      ],
    };
  }

  const counterparty = foundCounterparty ?? "Контрагент не указан (проверьте вручную)";
  const amount = foundAmount ?? "Сумма не распознана";
  const iban = foundIban ?? "IBAN не распознан";
  const unp = foundUnp ?? "не указан";
  const isKnownSafeIban = iban === "BY88BPSB30121544220199330000";

  const findings: Array<{
    field: string;
    previous: string;
    current: string;
    severity: "info" | "warning" | "critical";
    note: string;
  }> = [];

  if (foundIban) {
    findings.push({
      field: "IBAN получателя (OCR)",
      previous: "BY88BPSB30121544220199330000 (история)",
      current: iban,
      severity: isKnownSafeIban ? "info" : "critical",
      note: isKnownSafeIban
        ? "Распознанный IBAN совпадает с историей платежей."
        : "Распознанный IBAN не совпадает с прошлым счётом — проверьте контрагента на подмену реквизитов (BEC).",
    });
  }

  if (foundAmount || foundUnp) {
    findings.push({
      field: "Сумма и УНП (OCR)",
      previous: "Данные из счёта",
      current: `${amount} · УНП ${unp}`,
      severity: "warning",
      note: "Сверьте распознанные OCR-данные с оригиналом документа перед подписью.",
    });
  }

  const sourceKind = isPdf ? "PDF-документ" : isImage ? "Фото (OCR)" : "Текстовый документ";
  const extractedTextSummary = `Распознал ${sourceKind} «${file.name}» (${fileSizeKb} КБ): ${counterparty}, ${amount}, ${iban}.`;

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
        ["ocr.tesseract_wasm (локально в браузере)", "bank.mock/documents", "antifraud.iban_diff"],
        [
          { label: `Файл «${file.name}» обработан локально без отправки ПДн в публичный LLM`, passed: true },
          { label: isKnownSafeIban ? "Реквизиты совпали с историей" : "Требуется ручная сверка перед OTP", passed: true },
        ],
      ),
    ],
  };
}
