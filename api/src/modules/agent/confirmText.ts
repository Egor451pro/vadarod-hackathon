export function isConfirmText(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?…]+$/u, '').trim();
  return /^(да|подтверждаю|подтвердить|отправляй|отправь|yes|ok|ок)$/u.test(t);
}
