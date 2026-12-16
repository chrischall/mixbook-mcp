// Texts of old designs. Until the editor opens them they are in the markup of its Flash version, such as
// <P ALIGN="LEFT"><FONT FACE="Trebuchet MS" SIZE="20" COLOR="#333333">JUNE</FONT></P>, and have no document.

/** The fonts of today, with the old ones that each replaced. Futura replaced every other one. */
const REPLACED: Record<string, string[]> = {
  Alana: ['Little Days', 'Lucia'],
  Allura: ['Champagne'],
  Beton: ['Beton Com'],
  'Caslon Antique': ['Caslon LT Antique', 'Cowgirl'],
  'Century Gothic': ['Courier New'],
  Chaparral: ['Chaparral Pro', 'Genesis Serif Pro'],
  'Chevalier Com': ['Chevalier'],
  Didot: ['Didot Demi', 'Riesling'],
  'Futura Light': ['Lane Narrow'],
  Georgia: ['Sorts Mill Goudy'],
  'ITC Chino': ['Chino ITC Std'],
  'Josefin Slab': ['Alexandria'],
  'Mama Script': ['Mama Script Alternate'],
  'May Wilde': ['Linotype Notec'],
  'Melany Lane': ['Honey Script', 'Balmoral Com', 'Brock Script', 'Brush Script Std', 'Chopin Script', 'Gabrielle', 'Hasty HMK', 'Regency Script', 'Saginaw', 'Saginaw  Medium', 'Windsong'],
  'Neue Helvetica': ['Helvetica Neue LT Com', 'Helvetica Neue LT'],
  'News Gothic': ['NewsGothicStd', 'News Gothic Std'],
  Pacifico: ['Marketing Script'],
  Selima: ['Quilline Script'],
  Strangelove: ['Strange Love'],
  'Times New Roman PS': ['Times New Roman', 'Times', 'Bookman Old Style', 'Bookman Old Style Std', 'Adler', 'Alleycat ICG', 'Cooper Black', 'Coquette', 'Goudy Ornate MT', 'Pixie', 'PixieFont', 'Serif Medium'],
  'Trend Slab': ['Yearbook Solid'],
};
const RENAMED = new Map(Object.entries(REPLACED).flatMap(([now, old]) => old.map((name) => [name, now] as const)));

/** Line heights by font. An old name goes before the new one. */
const LINE_HEIGHTS: Record<string, number> = {
  Alexandria: 1.2, 'American Typewriter': 1.18, 'Bookman Old Style Std': 1.35, 'Bookman Old Style': 1.35, Champagne: 0.9, 'Courier New': 1.35, Cowgirl: 1, 'Didot Demi': 1.18,
  'Genesis Serif Pro': 1.1, 'Honey Script': 0.99, Lilly: 2, 'Linotype Notec': 1.45, 'Little Days': 1.36, Lucia: 0.85, 'Mama Script Alternate': 1.47, 'Marketing Script': 1.46,
  'Sorts Mill Goudy': 1.3, 'Yearbook Solid': 0.9,
  'Ahkio Thin': 1.15, Alana: 2.15, 'Bebas Neue': 1.19, 'Bebas Neue Light': 1.2, Bentham: 1.13, Beton: 1.19, 'Burgues Script': 2.7, 'Carolyna Pro Black': 1.77, 'Caslon Antique': 1.1,
  'Century Gothic': 1.22, Chaparral: 0.98, 'Chevalier Com': 1.15, Compendium: 2.5, Didot: 1.17, Futura: 1.3, 'Futura Light': 1.3, Georgia: 1.14, 'Go Gipsy': 1.7, 'ITC Chino': 1.18,
  'La Portenia De La Boca': 1.3, 'La Portenia De La Recoleta': 1.3, 'Mama Script': 1.45, 'Melany Lane': 1.45, 'Miss Le Gates': 1.8, 'Mrs Eaves': 1.1, 'Mrs Eaves Petit Caps': 0.9,
  'Mrs Eaves Small Caps': 0.92, 'Neue Helvetica': 1.12, 'News Gothic': 1, Raleway: 1.18, 'Raleway Thin': 1.19, 'Rolling Pen': 1.95, Romany: 1.27, Strangelove: 0.9, 'Thirsty Soft': 1.3,
  'Thirsty Rough': 1.33, 'Times New Roman PS': 1.14, 'Trebuchet MS': 1.17, 'Trend Slab': 1, 'Trend Hand Made': 1, 'True North Inline': 1.32, 'Veneer Two': 1.2,
};

type Look = Record<string, string | number>;

/** What a tag changes about the text in it. */
function lookOf(tag: string, attributes: string): Look {
  const attr = (name: string): string | undefined => new RegExp(`\\b${name}="([^"]*)"`, 'i').exec(attributes)?.[1];
  if (tag === 'B') return { 'font-weight': 700 };
  if (tag === 'I') return { 'font-style': 'italic' };
  if (tag === 'A') return { variable: (attr('href') ?? '').replace(/^event:/, '') };
  const [face, size, color] = ['face', 'size', 'color'].map(attr);
  const family = face && (RENAMED.get(face) ?? (face in LINE_HEIGHTS || face in REPLACED ? face : 'Futura'));
  return {
    ...(family ? { 'font-family': family, 'font-weight': face === 'Didot Demi' ? 700 : 400, 'font-style': 'normal', 'line-height': LINE_HEIGHTS[face!] ?? LINE_HEIGHTS[family] ?? 1.14 } : {}),
    ...(size ? { 'font-size': size } : {}),
    ...(color ? { color } : {}),
  };
}

/** The same text as the editor of today saves it. */
export function modernDoc(old: string): string {
  const markup = /<p\b/i.test(old) ? old : `<P>${old}</P>`;
  const open: Look[] = [{}];
  let look: Look = {};
  let runs = '';
  let doc = '';
  const run = (text: string) => `<s ${Object.entries(look).map(([key, value]) => `${key}="${value}"`).join(' ')}>${text}</s>`;
  for (const [, close, name, attributes, text] of markup.matchAll(/<(\/?)(\w+)([^>]*)>|([^<]+)/g)) {
    const tag = name?.toUpperCase();
    if (text !== undefined) runs += run(text);
    else if (tag === 'P' && !close) {
      doc += `<p text-align="${(/align="(\w+)"/i.exec(attributes!)?.[1] ?? 'left').toLowerCase()}">`;
      runs = '';
      look = open.at(-1)!;
    } else if (tag === 'P') doc += `${runs || run('')}</p>`;
    else if (['FONT', 'B', 'I', 'A'].includes(tag!)) {
      if (close) open.pop();
      else open.push({ ...open.at(-1), ...lookOf(tag!, attributes!) });
      // An empty paragraph keeps the look of the empty tag in it.
      if (!close || runs) look = open.at(-1)!;
    }
  }
  return doc;
}
