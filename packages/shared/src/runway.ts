const durationQuery = /на\s*сколько|сколько\s+(?:ещ[её]\s+)?(?:(?:мне|нам)\s+)?(?:хват|ват)ит|до как\p{L}* (?:даты|числа|дня)|как долго|через сколько|до конца (?:месяца|недели)/iu;
const specifiedDuration = /на (?:(?:\d+|один|одна|одну|дв[ае]|три|четыре|пять|шесть|семь|восемь|девять|десять)\s+)?(?:день|дня|дней|недел\p{L}*|месяц\p{L}*)(?!\p{L})/iu;
const enough = /(?<!\p{L})(?:хват|ват)ит(?!\p{L})/iu;
const funds = /деньг|денег|средств|остат|баланс|выручк/iu;
const depletion = /законч|иссяк|продерж|дотян/iu;

export function isRunwayQuestion(text: string): boolean {
  return (durationQuery.test(text) || specifiedDuration.test(text)) &&
    (enough.test(text) || (funds.test(text) && depletion.test(text)));
}
