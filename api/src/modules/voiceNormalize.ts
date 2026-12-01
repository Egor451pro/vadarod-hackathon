/** Post-process Whisper STT for banking demo phrases (ru). */
export function normalizeVoiceTranscript(text: string): string {
  let value = text.replace(/\s+/g, ' ').trim();
  if (!value) return value;

  // Spoken "О-о-о" / "о о о" / "Ооо" → legal form ООО
  value = value.replace(/(?<!\p{L})о(?:[\s\-–—]*о){2}(?!\p{L})/giu, 'ООО');

  // Drop spurious excitement after counterparty / bank names in payment phrases
  value = value.replace(
    /(?<=(?:ООО|ОАО|РУП|УП|ИП|ЗАО|ЧУП|банк)\s+[\p{L}"«»-]{2,40})!+/giu,
    '',
  );
  value = value.replace(/(?<!\p{L})Альфа!+/giu, 'Альфа');

  return value.replace(/\s+/g, ' ').trim();
}
