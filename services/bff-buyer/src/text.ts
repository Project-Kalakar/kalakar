import type { BuyerText } from '@kalakar/contracts/buyer';

const ITEM = /^(?:[-*•]|\d{1,3}[.)])\s+/;

/**
 * The catalogue's Markdown as a page shows it (DM-10 §10): paragraphs, and the items of its lists.
 * Nothing else is read: no HTML, no links, no images, so nothing typed into the console can
 * become markup on a public page.
 */
export function textOf(markdown: string | null | undefined): BuyerText {
  const paragraphs: string[] = [];
  const items: string[] = [];
  if (markdown === null || markdown === undefined) return { paragraphs, items };
  for (const block of markdown.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    if (lines.length === 0) continue;
    if (lines.every((line) => ITEM.test(line))) {
      items.push(...lines.map((line) => plain(line.replace(ITEM, ''))));
    } else {
      paragraphs.push(plain(lines.join(' ')));
    }
  }
  return { paragraphs, items };
}

/** Emphasis and code marks taken out: the words stay. */
function plain(text: string): string {
  return text
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^#{1,6}\s+/, '');
}

/** The first sentence or so of some text, for a card's line. */
export function lineOf(text: string | null | undefined): string | null {
  const first = textOf(text).paragraphs[0];
  return first ?? null;
}
