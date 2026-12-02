export function bankActivityLabel(method: string, path: string): string {
  const route = path.split('?')[0] ?? '';
  if (route.endsWith('/balance')) return 'Проверка остатка на счёте';
  if (route.endsWith('/counterparties')) return 'Поиск в справочнике контрагентов';
  if (route.endsWith('/sign')) return 'Подписание платежа';
  if (/\/documents(?:\/[^/]+)?$/.test(route)) {
    if (method === 'POST') return 'Создание черновика платежа';
    if (method === 'PATCH') return 'Заполнение реквизитов черновика';
    return 'Получение данных о платежах';
  }
  if (/\/clients\/[^/]+$/.test(route)) return 'Получение сведений о клиенте и счетах';
  return 'Получение банковских данных';
}

export function bankActivityResult(status: number): string {
  if (status >= 200 && status < 300) return 'Успешно';
  if (status === 404) return 'Данные не найдены';
  if (status === 401 || status === 403) return 'Нет доступа к данным';
  if (status === 400 || status === 409 || status === 422) return 'Проверьте данные операции';
  return 'Банковский сервис временно недоступен. Попробуйте ещё раз.';
}
