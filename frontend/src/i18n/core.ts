// Translation core: the current language, the dictionaries, and the functions
// that turn a key (or a backend message code) into text.
//
// It has no React dependency, so plain modules (validation, formatting) can
// use it too. React components use the hook in ./index.tsx, which re-renders
// them when the language changes.
//
// Dictionaries: ./en.ts (the reference: every key must exist there), ./fr.ts
// and ./ar.ts (TypeScript refuses to build if one of them misses a key).
//
//   t("search.title")                        -> "Plan a trip" / "Planifier un voyage" / "خطّط لرحلة"
//   t("hotels.within", { radius: 1500 })     -> placeholders are written {radius}
//   tp("unit.night", 3)                      -> plural forms from Intl.PluralRules ("3 nights",
//                                               "3 nuits", "3 ليالٍ"); Arabic has six forms
//   tm({ code: "checkin.past", params, text }) -> a message from the backend or from the
//                                               Zod schemas, looked up as "msg.checkin.past"

import { en } from "./en";
import { fr } from "./fr";
import { ar } from "./ar";

export type Lang = "en" | "fr" | "ar";
export type Key = keyof typeof en;
/** Keys that have plural forms ("unit.night.one", "unit.night.other"...), without the suffix. */
export type PluralKey = Key extends infer K ? (K extends `${infer Base}.other` ? Base : never) : never;

/** A translatable message: same shape as the backend's messages.Message. */
export interface Msg {
  code: string;
  params?: Record<string, string>;
  text: string;
}

export function msg(code: string, text: string, params?: Record<string, string | number>): Msg {
  return {
    code,
    text,
    params: params ? Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) : undefined,
  };
}

export interface LanguageInfo {
  code: Lang;
  /** Name of the language in that language. */
  name: string;
  /** Short label for the switcher. */
  short: string;
  dir: "ltr" | "rtl";
  /** BCP 47 locale for dates and numbers. Arabic uses the Algerian locale with Western digits. */
  locale: string;
  /** First day of the week, 0 = Sunday ... 6 = Saturday. */
  weekStart: number;
}

export const LANGUAGES: LanguageInfo[] = [
  { code: "en", name: "English", short: "EN", dir: "ltr", locale: "en-GB", weekStart: 1 },
  { code: "fr", name: "Français", short: "FR", dir: "ltr", locale: "fr-FR", weekStart: 1 },
  { code: "ar", name: "العربية", short: "ع", dir: "rtl", locale: "ar-DZ-u-nu-latn", weekStart: 6 },
];

const DICTIONARIES: Record<Lang, Record<string, string>> = { en, fr, ar };
const STORAGE_KEY = "travel-agency.lang";

function isLang(value: unknown): value is Lang {
  return value === "en" || value === "fr" || value === "ar";
}

/** Saved choice first, then the browser's language, then English. */
export function detectLanguage(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    // Storage can be unavailable (private mode): fall through.
  }
  const browser = (navigator.language || "en").slice(0, 2).toLowerCase();
  return isLang(browser) ? browser : "en";
}

let current: Lang = detectLanguage();

export function getLang(): Lang {
  return current;
}

export function setCurrentLang(lang: Lang) {
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not saved: the choice still applies to this visit.
  }
}

export function languageInfo(lang: Lang = current): LanguageInfo {
  return LANGUAGES.find((item) => item.code === lang)!;
}

export function getLocale(): string {
  return languageInfo().locale;
}

function lookup(key: string): string | undefined {
  return DICTIONARIES[current][key] ?? DICTIONARIES.en[key];
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

export function translate(key: Key, params?: Record<string, string | number>): string {
  return interpolate(lookup(key) ?? key, params);
}

export function translatePlural(key: PluralKey, count: number, params?: Record<string, string | number>): string {
  const category = new Intl.PluralRules(getLocale()).select(count);
  const template = lookup(`${key}.${category}`) ?? lookup(`${key}.other`) ?? key;
  return interpolate(template, { count: new Intl.NumberFormat(getLocale()).format(count), ...params });
}

/**
 * Translates a message coming from the backend or from the Zod schemas.
 * Parameter values that are themselves words of the backend ("hotels",
 * "departure", "email"...) are translated through the "value.*" keys.
 * Unknown codes fall back to the English text, so nothing is ever blank.
 */
export function translateMessage(message: Msg | string): string {
  if (typeof message === "string") return message;
  const template = lookup(`msg.${message.code}`);
  if (template === undefined) return message.text;
  const params: Record<string, string> = {};
  for (const [name, value] of Object.entries(message.params ?? {})) params[name] = translateParam(value);
  return interpolate(template, params);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/** A parameter of a message: a date, a word of the backend, or a list of such words. */
function translateParam(value: string): string {
  if (ISO_DATE.test(value)) return localDate(value);
  if (ISO_DATE_TIME.test(value)) return localDate(value.slice(0, 10));
  const words = value.split(", ");
  // "email, phone" -> "e-mail, phone" / "e-mail, téléphone": only when every item is a known word.
  if (words.every((word) => lookup(`value.${word}`) !== undefined)) {
    return words.map((word) => lookup(`value.${word}`)).join(lookup("common.separator") ?? ", ");
  }
  return value;
}

/**
 * Dates inside messages are written the local way ("20 novembre 2026",
 * "20 نوفمبر 2026") instead of "2026-11-20", which also keeps them readable
 * inside right-to-left Arabic text.
 */
function localDate(isoDate: string): string {
  const timestamp = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(timestamp)) return isoDate;
  return new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    timestamp,
  );
}

/** "check_in_date" -> "Check-in" in the current language, or the raw name if unknown. */
export function translateFieldName(field: string): string {
  const base = field.replace(/\[\d+\]/g, "").split(".").pop() ?? field;
  return lookup(`field.${base}`) ?? field;
}
