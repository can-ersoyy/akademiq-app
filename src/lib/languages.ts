/** Languages in which a course can be read. Also used by the server. The right-to-left ones come last. */
export const LANGUAGES = {
  en: 'English', de: 'German', tr: 'Turkish', es: 'Spanish', fr: 'French', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', pl: 'Polish', ru: 'Russian', uk: 'Ukrainian', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', hi: 'Hindi', ar: 'Arabic', fa: 'Persian', he: 'Hebrew', ur: 'Urdu',
} as const
export type Lang = keyof typeof LANGUAGES
export const isLang = (s: unknown): s is Lang => typeof s === 'string' && Object.hasOwn(LANGUAGES, s)
export const languageName = (s: string | undefined) => (isLang(s) ? LANGUAGES[s] : 'English')
/** These are written from the right to the left, so their texts need dir="rtl". */
const RTL = new Set(['ar', 'fa', 'he', 'ur'])
export const isRtl = (lang: string | undefined) => !!lang && RTL.has(lang)

const h = (idea: string, explanation: string, formulas: string, example: string, mistakes: string, cards: string, practise: string, sources: string) => ({ idea, explanation, formulas, example, mistakes, cards, practise, sources })
/** The headings inside a topic. */
export const HEADINGS: Record<Lang, ReturnType<typeof h>> = {
  en: h('The idea', 'Explanation', 'Formulas to know', 'Example', 'Typical mistakes', 'Test yourself', 'Practise', 'Sources'),
  de: h('Die Idee', 'Erklärung', 'Wichtige Formeln', 'Beispiel', 'Typische Fehler', 'Teste dich selbst', 'Üben', 'Quellen'),
  tr: h('Temel fikir', 'Açıklama', 'Önemli formüller', 'Örnek', 'Sık yapılan hatalar', 'Kendini test et', 'Alıştırma', 'Kaynaklar'),
  es: h('La idea', 'Explicación', 'Fórmulas importantes', 'Ejemplo', 'Errores típicos', 'Ponte a prueba', 'Practicar', 'Fuentes'),
  fr: h('L’idée', 'Explication', 'Formules à connaître', 'Exemple', 'Erreurs typiques', 'Teste-toi', 'S’entraîner', 'Sources'),
  it: h('L’idea', 'Spiegazione', 'Formule importanti', 'Esempio', 'Errori tipici', 'Mettiti alla prova', 'Esercitarsi', 'Fonti'),
  pt: h('A ideia', 'Explicação', 'Fórmulas importantes', 'Exemplo', 'Erros típicos', 'Testa-te', 'Praticar', 'Fontes'),
  nl: h('Het idee', 'Uitleg', 'Belangrijke formules', 'Voorbeeld', 'Typische fouten', 'Test jezelf', 'Oefenen', 'Bronnen'),
  pl: h('Główna idea', 'Wyjaśnienie', 'Ważne wzory', 'Przykład', 'Typowe błędy', 'Sprawdź się', 'Ćwiczenia', 'Źródła'),
  ru: h('Идея', 'Объяснение', 'Важные формулы', 'Пример', 'Типичные ошибки', 'Проверь себя', 'Практика', 'Источники'),
  uk: h('Ідея', 'Пояснення', 'Важливі формули', 'Приклад', 'Типові помилки', 'Перевір себе', 'Практика', 'Джерела'),
  zh: h('核心思想', '讲解', '重要公式', '例子', '常见错误', '自我测试', '练习', '来源'),
  ja: h('考え方', '解説', '重要な公式', '例', 'よくある間違い', '自己テスト', '練習', '出典'),
  ko: h('핵심 아이디어', '설명', '중요한 공식', '예시', '흔한 실수', '스스로 테스트', '연습', '출처'),
  hi: h('मूल विचार', 'व्याख्या', 'महत्वपूर्ण सूत्र', 'उदाहरण', 'आम गलतियाँ', 'खुद को परखें', 'अभ्यास', 'स्रोत'),
  ar: h('الفكرة', 'الشرح', 'الصيغ المهمة', 'مثال', 'أخطاء شائعة', 'اختبر نفسك', 'تمرين', 'المصادر'),
  fa: h('ایده اصلی', 'توضیح', 'فرمول‌های مهم', 'مثال', 'خطاهای رایج', 'خودت را بسنج', 'تمرین', 'منابع'),
  he: h('הרעיון', 'הסבר', 'נוסחאות חשובות', 'דוגמה', 'טעויות נפוצות', 'בדוק את עצמך', 'תרגול', 'מקורות'),
  ur: h('بنیادی خیال', 'وضاحت', 'اہم فارمولے', 'مثال', 'عام غلطیاں', 'خود کو پرکھیں', 'مشق', 'ذرائع'),
}
