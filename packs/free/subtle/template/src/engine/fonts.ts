import {staticFile} from 'remotion';
import type {FontSpec, Style} from './types';

const loaded = new Set<string>();

/** Every {family, file, weight} object anywhere in the style JSON is a font to load from fonts/. */
export function fontSpecs(style: unknown, out: FontSpec[] = []): FontSpec[] {
  if (style && typeof style === 'object') {
    const o = style as Record<string, any>;
    if (typeof o.file === 'string' && typeof o.family === 'string') out.push(o as FontSpec);
    else for (const v of Object.values(o)) fontSpecs(v, out);
  }
  return out;
}

/**
 * Bundled fonts that cannot draw every character a caption may carry (checked against each file's cmap for
 * 0-9 $ ₹ € £ % , . x). A word with a missing character is drawn, and measured, in the closest font that has it.
 */
const PLAYFAIR_ITALIC: FontSpec = {family: 'Playfair Display Medium Italic', file: 'PlayfairDisplay-MediumItalic.ttf', weight: 500};
export const GLYPH_GAPS: Record<string, {missing: string; fallback: FontSpec}> = {
  'CourierPrime-Bold.ttf': {missing: '₹', fallback: {family: 'Inter Bold', file: 'Inter-Bold.ttf', weight: 700}},
  'CourierPrime-Regular.ttf': {missing: '₹', fallback: {family: 'Inter Regular', file: 'Inter-Regular.ttf', weight: 400}},
  'InstrumentSerif-Italic.ttf': {missing: '₹', fallback: PLAYFAIR_ITALIC},
  'InstrumentSerif-Regular.ttf': {missing: '₹', fallback: PLAYFAIR_ITALIC},
  'ArchivoBlack-Regular.ttf': {missing: '₹', fallback: {family: 'Montserrat Black', file: 'Montserrat-Black.ttf', weight: 900}},
  'PinyonScript-Regular.ttf': {missing: '₹', fallback: PLAYFAIR_ITALIC},
  'AbrilFatface-Regular.ttf': {missing: '₹', fallback: {family: 'Playfair Display Black Italic', file: 'PlayfairDisplay-BlackItalic.ttf', weight: 900}},
  'Corben-Bold.ttf': {missing: '₹', fallback: {family: 'Playfair Display Black Italic', file: 'PlayfairDisplay-BlackItalic.ttf', weight: 900}},
  'GloriaHallelujah-Regular.ttf': {missing: '₹', fallback: {family: 'Caveat SemiBold', file: 'Caveat-SemiBold.ttf', weight: 600}},
  'LibreBaskerville-wght.ttf': {missing: '₹', fallback: PLAYFAIR_ITALIC},
  'ReenieBeanie-Regular.ttf': {missing: '₹', fallback: {family: 'Caveat SemiBold', file: 'Caveat-SemiBold.ttf', weight: 600}},
};

/**
 * Indian scripts and Urdu. No style's own font has these letters, so a word written in one of them is drawn, and
 * measured, in the matching Noto font at the style's weight (all are variable fonts; Nastaliq covers 400 to 700).
 * Words in Latin letters keep the style's font, so a Hinglish caption looks exactly like an English one.
 */
type ScriptFont = {name: string; test: RegExp; family: string; file: string; min: number; max: number};
const RTL_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
export const SCRIPT_FONTS: ScriptFont[] = [
  {name: 'Devanagari', test: /[\u0900-\u097F]/, family: 'Noto Sans Devanagari', file: 'NotoSansDevanagari-wght.ttf', min: 100, max: 900},
  {name: 'Bengali', test: /[\u0980-\u09FF]/, family: 'Noto Sans Bengali', file: 'NotoSansBengali-wght.ttf', min: 100, max: 900},
  {name: 'Gurmukhi', test: /[\u0A00-\u0A7F]/, family: 'Noto Sans Gurmukhi', file: 'NotoSansGurmukhi-wght.ttf', min: 100, max: 900},
  {name: 'Gujarati', test: /[\u0A80-\u0AFF]/, family: 'Noto Sans Gujarati', file: 'NotoSansGujarati-wght.ttf', min: 100, max: 900},
  {name: 'Odia', test: /[\u0B00-\u0B7F]/, family: 'Noto Sans Oriya', file: 'NotoSansOriya-wght.ttf', min: 100, max: 900},
  {name: 'Tamil', test: /[\u0B80-\u0BFF]/, family: 'Noto Sans Tamil', file: 'NotoSansTamil-wght.ttf', min: 100, max: 900},
  {name: 'Telugu', test: /[\u0C00-\u0C7F]/, family: 'Noto Sans Telugu', file: 'NotoSansTelugu-wght.ttf', min: 100, max: 900},
  {name: 'Kannada', test: /[\u0C80-\u0CFF]/, family: 'Noto Sans Kannada', file: 'NotoSansKannada-wght.ttf', min: 100, max: 900},
  {name: 'Malayalam', test: /[\u0D00-\u0D7F]/, family: 'Noto Sans Malayalam', file: 'NotoSansMalayalam-wght.ttf', min: 100, max: 900},
  {name: 'Urdu', test: RTL_RE, family: 'Noto Nastaliq Urdu', file: 'NotoNastaliqUrdu-wght.ttf', min: 400, max: 700},
];

/**
 * Arabic (and Persian, Darija...) as opposed to Urdu: Arabic-script text with none of Urdu's own letters
 * (ٹ ڈ ڑ ں ھ ہ ۃ ے ۓ). Each style keeps its character in Arabic: the Arabic font is chosen from the style's own font,
 * so a serif style gets Naskh, a script style gets Ruqaa, a heavy condensed style gets Lalezar, and so on.
 */
const URDU_ONLY_RE = /[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06C3\u06D2\u06D3]/;
export const isArabic = (text: string) => RTL_RE.test(text) && !URDU_ONLY_RE.test(text);
type ArabicFont = {family: string; file: string | ((w: number) => string); min: number; max: number};
const AR_SANS: ArabicFont = {family: 'Subtle Cairo', file: 'Cairo-wght.ttf', min: 200, max: 1000};
const AR_SERIF: ArabicFont = {family: 'Subtle Amiri', file: (w) => (w >= 600 ? 'Amiri-Bold.ttf' : 'Amiri-Regular.ttf'), min: 400, max: 700};
const AR_SCRIPT: ArabicFont = {family: 'Subtle Aref Ruqaa', file: (w) => (w >= 600 ? 'ArefRuqaa-Bold.ttf' : 'ArefRuqaa-Regular.ttf'), min: 400, max: 700};
const AR_DISPLAY: ArabicFont = {family: 'Subtle Lalezar', file: 'Lalezar-Regular.ttf', min: 400, max: 400};
const AR_MONO: ArabicFont = {family: 'Subtle Plex Arabic', file: (w) => (w >= 600 ? 'IBMPlexSansArabic-Bold.ttf' : 'IBMPlexSansArabic-Regular.ttf'), min: 400, max: 700};
const AR_KUFI: ArabicFont = {family: 'Subtle Reem Kufi', file: 'ReemKufi-wght.ttf', min: 400, max: 700};
const AR_ROUND: ArabicFont = {family: 'Subtle Marhey', file: 'Marhey-wght.ttf', min: 300, max: 700};
const AR_POSTER: ArabicFont = {family: 'Subtle Rakkas', file: 'Rakkas-Regular.ttf', min: 400, max: 400};
export const ARABIC_FAMILIES = new Set(['Subtle Cairo', 'Subtle Amiri', 'Subtle Aref Ruqaa', 'Subtle Lalezar', 'Subtle Plex Arabic', 'Subtle Reem Kufi', 'Subtle Marhey', 'Subtle Rakkas']);
export const ARABIC_FONTS = {sans: AR_SANS, serif: AR_SERIF, script: AR_SCRIPT, display: AR_DISPLAY, mono: AR_MONO, kufi: AR_KUFI, round: AR_ROUND, poster: AR_POSTER};
/** The Arabic partner of a style's Latin font (a style JSON may also set `arabic: "serif"` etc. to choose). */
export function arabicFor(font: FontSpec, choice?: string): ArabicFont {
  if (choice && (ARABIC_FONTS as any)[choice]) return (ARABIC_FONTS as any)[choice];
  const f = font.file;
  if (/Pinyon|Caveat|Gloria|Reenie/.test(f)) return AR_SCRIPT;
  if (/Instrument|Playfair|Baskerville|Corben/.test(f)) return AR_SERIF;
  if (/Abril/.test(f)) return AR_POSTER;
  if (/Anton|Bebas/.test(f)) return AR_DISPLAY;
  if (/Courier/.test(f)) return AR_MONO;
  return AR_SANS;
}
const arabicSpec = (af: ArabicFont, weight = 400): FontSpec => {
  const w = Math.min(af.max, Math.max(af.min, weight));
  return {family: af.family, file: typeof af.file === 'string' ? af.file : af.file(w), weight: w};
};
let ARABIC_CHOICE: string | undefined;
/** Set by the Captions component from the style's `arabic` key (or the site's picker). */
export const setArabicChoice = (c?: string) => { ARABIC_CHOICE = c; };

/** The script font for `text`, if it is written in an Indian script or Urdu. */
export const scriptFont = (text: string) => SCRIPT_FONTS.find((s) => s.test.test(text));

/** Written right to left (Arabic, Urdu, any Arabic script). */
export const isRtl = (text: string) => RTL_RE.test(text);

/**
 * The letters of a word for styles that animate one letter at a time. A word in an Indian script or Urdu stays whole:
 * its letters join and stack (conjuncts, vowel signs, Nastaliq), so splitting it would draw broken shapes.
 */
export const letters = (text: string): string[] => (scriptFont(text) ? [text] : [...text]);

/** `font`, or its fallback when `text` has a character the font lacks (an Indian script, Urdu, or a missing ₹). */
export function fontWithGlyphs(font: FontSpec, text: string): FontSpec {
  if (isArabic(text)) return arabicSpec(arabicFor(font, ARABIC_CHOICE), font.weight ?? 400);
  const sc = scriptFont(text);
  if (sc) return {family: sc.family, file: sc.file, weight: Math.min(sc.max, Math.max(sc.min, font.weight ?? 400))};
  const g = GLYPH_GAPS[font.file];
  return g && [...g.missing].some((ch) => text.includes(ch)) ? g.fallback : font;
}

/** Loads the style's fonts, plus the script fonts `text` (every caption word) needs. */
export async function loadFonts(style: Style, text = '') {
  const specs = fontSpecs(style);
  for (const f of [...specs]) if (GLYPH_GAPS[f.file]) specs.push(GLYPH_GAPS[f.file].fallback);
  if (isArabic(text)) {
    // every Arabic partner of the style's fonts, at each weight the style uses
    const choice = (style as any).arabic as string | undefined;
    setArabicChoice(choice);
    for (const f of fontSpecs(style)) specs.push(arabicSpec(arabicFor(f, choice), f.weight ?? 400));
    specs.push(arabicSpec(AR_SANS, 400));
  } else for (const sc of SCRIPT_FONTS) if (sc.test.test(text)) specs.push({family: sc.family, file: sc.file, weight: sc.min});
  await Promise.all(
    specs.map(async (f) => {
      const key = `${f.family}|${f.file}`;
      if (loaded.has(key)) return;
      // A variable font (file name holds `wght`) is registered with its whole weight range, so the CSS weight picks the
      // instance; with a single weight the browser keeps the font's default (lightest) instance.
      const weight = /wght/.test(f.file) ? '100 900' : String(f.weight);
      const face = new FontFace(f.family, `url(${staticFile(f.file)})`, {weight});
      await face.load();
      document.fonts.add(face);
      loaded.add(key);
    }),
  );
  await document.fonts.ready;
}

/** Captions whose Arabic words end in a right-to-left mark: drawn in a left-to-right SVG, their punctuation then stays
 * on the left (the end) of the word in every style. Words that already carry the mark are left alone. */
export function markRtl<T extends {pages: any[]; big?: any[]}>(c: T): T {
  const fix = (t: string) => (typeof t === 'string' && RTL_RE.test(t) && !t.endsWith('\u200F') ? t + '\u200F' : t);
  if (!c.pages.some((p) => p.words.some((w: any) => RTL_RE.test(w.text)))) return c;
  return {...c, pages: c.pages.map((p) => ({...p, words: p.words.map((w: any) => ({...w, text: fix(w.text)}))})),
    big: c.big?.map((b) => ({...b, text: fix(b.text)}))};
}
