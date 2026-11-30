/**
 * A small markdown subset for agent prose, parsed into an AST that is rendered as React elements
 * (never as HTML): headings (shown as h3/h4), paragraphs, lists, quotes, fenced code, GFM tables
 * (≤ 8 columns, ≤ 40 rows), and inline strong, em, code and links. Raw HTML stays literal text; images become "alt (url)" text; only
 * http(s) links are links.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] };

export type MdBlock =
  | { type: 'heading'; level: 3 | 4; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; items: Inline[][] }
  | { type: 'quote'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'table'; align: TableAlign[]; head: Inline[][]; rows: Inline[][][] };

export type TableAlign = 'left' | 'center' | 'right' | null;

export const TABLE_MAX_COLUMNS = 8;
export const TABLE_MAX_ROWS = 40;

const SAFE_LINK = /^https?:\/\//i;

function pushText(out: Inline[], text: string): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last?.type === 'text') last.text += text;
  else out.push({ type: 'text', text });
}

/** Parse inline markup (bounded recursion through strong/em/link labels). */
export function parseInline(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) {
        out.push({ type: 'code', text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (depth < 4 && (src.startsWith('**', i) || src.startsWith('__', i))) {
      const mark = src.slice(i, i + 2);
      const end = src.indexOf(mark, i + 2);
      if (end > i + 2) {
        out.push({ type: 'strong', children: parseInline(src.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }
    if (depth < 4 && (c === '*' || c === '_')) {
      const end = src.indexOf(c, i + 1);
      const prev = src[i - 1];
      const wordInside = c === '_' && prev !== undefined && /\w/.test(prev);
      if (end > i + 1 && !wordInside && src[i + 1] !== ' ') {
        out.push({ type: 'em', children: parseInline(src.slice(i + 1, end), depth + 1) });
        i = end + 1;
        continue;
      }
    }
    if (c === '!' && src[i + 1] === '[') {
      const m = /^!\[([^\]]*)\]\(([^)\s]*)\)/.exec(src.slice(i));
      if (m) {
        pushText(out, m[2] ? `${m[1]} (${m[2]})` : (m[1] ?? ''));
        i += m[0].length;
        continue;
      }
    }
    if (c === '[') {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(src.slice(i));
      if (m) {
        const label = m[1] as string;
        const href = m[2] as string;
        if (SAFE_LINK.test(href) && depth < 4)
          out.push({ type: 'link', href, children: parseInline(label, depth + 1) });
        else pushText(out, label);
        i += m[0].length;
        continue;
      }
    }
    pushText(out, c);
    i++;
  }
  return out;
}

/**
 * The cells of a table row: split on `|` outside code spans; `\|` is a literal pipe; a leading
 * and a trailing pipe are optional.
 */
export function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let inCode = false;
  const text = line.trim();
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === '\\' && text[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (c === '`') {
      inCode = !inCode;
      cell += c;
    } else if (c === '|' && !inCode) {
      cells.push(cell);
      cell = '';
    } else cell += c;
  }
  cells.push(cell);
  if (text.startsWith('|')) cells.shift();
  if (text.endsWith('|') && !text.endsWith('\\|') && cells.length) cells.pop();
  return cells.map((c) => c.trim());
}

const DELIMITER_CELL = /^:?-+:?$/;

/** The alignments of a delimiter row (`|---|:---:|`), or null when it isn't one. */
function delimiterRow(line: string, columns: number): TableAlign[] | null {
  if (!line.includes('-')) return null;
  const cells = splitRow(line);
  if (cells.length !== columns || !cells.every((c) => DELIMITER_CELL.test(c))) return null;
  return cells.map((c) =>
    c.startsWith(':') && c.endsWith(':')
      ? 'center'
      : c.endsWith(':')
        ? 'right'
        : c.startsWith(':')
          ? 'left'
          : null,
  );
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const FENCE = /^\s*(```|~~~)/;

export function parseMarkdown(markdown: string): MdBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length)
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join(' ')) });
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const marker = fence[1] as string;
      const code: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] as string).trimStart().startsWith(marker)) {
        code.push(lines[i] as string);
        i++;
      }
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const level = (heading[1] as string).length <= 3 ? 3 : 4;
      blocks.push({ type: 'heading', level, children: parseInline((heading[2] as string).trim()) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const ordered = !bullet;
      const items: Inline[][] = [];
      let j = i;
      for (; j < lines.length; j++) {
        const m = (ordered ? NUMBERED : BULLET).exec(lines[j] as string);
        if (m) items.push(parseInline((m[1] as string).trim()));
        else if (
          (lines[j] as string).trim() &&
          /^\s{2,}/.test(lines[j] as string) &&
          items.length
        ) {
          const last = items[items.length - 1] as Inline[];
          last.push(...parseInline(` ${(lines[j] as string).trim()}`));
        } else break;
      }
      blocks.push({ type: 'list', ordered, items });
      i = j - 1;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length) {
      const header = splitRow(line);
      const align = header.length > 1 ? delimiterRow(lines[i + 1] as string, header.length) : null;
      if (align) {
        flush();
        const width = Math.min(header.length, TABLE_MAX_COLUMNS);
        const fit = (cells: string[]) =>
          Array.from({ length: width }, (_, k) => parseInline(cells[k] ?? ''));
        const rows: Inline[][][] = [];
        let j = i + 2;
        for (; j < lines.length; j++) {
          const row = lines[j] as string;
          if (!row.trim() || !row.includes('|')) break;
          if (rows.length < TABLE_MAX_ROWS) rows.push(fit(splitRow(row)));
        }
        blocks.push({ type: 'table', align: align.slice(0, width), head: fit(header), rows });
        i = j - 1;
        continue;
      }
    }
    const quote = QUOTE.exec(line);
    if (quote) {
      flush();
      const text: string[] = [];
      let j = i;
      for (; j < lines.length; j++) {
        const m = QUOTE.exec(lines[j] as string);
        if (!m) break;
        text.push(m[1] as string);
      }
      blocks.push({ type: 'quote', children: parseInline(text.join(' ').trim()) });
      i = j - 1;
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}
