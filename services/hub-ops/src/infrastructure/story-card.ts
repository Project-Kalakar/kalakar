import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { encode } from 'uqr';

/** What the card says. Everything here is public or consented, and nothing is made up for it. */
export interface StoryCard {
  /** The listing's published title, or null for a piece with no page yet. */
  readonly title: string | null;
  readonly craft: { readonly name: string; readonly about: string | null } | null;
  /** Only what the maker agreed to show; null when they are withheld or never agreed. */
  readonly maker: {
    readonly name: string;
    readonly village: string | null;
    readonly story: string | null;
  } | null;
  readonly care: string | null;
  /** Twelve characters, as on the tag. */
  readonly reference: string;
  /** The certificate's address, once the site has one; until then no QR code is printed. */
  readonly certificate: string | null;
  /** It is a test account's piece: the card says so, so that it never leaves in a real parcel. */
  readonly sample: boolean;
}

const here = createRequire(import.meta.url);
const face = (name: string) => here.resolve(`@fontsource/${name}.woff`);
const FONTS = {
  title: face('bodoni-moda/files/bodoni-moda-latin-500-normal'),
  titleExt: face('bodoni-moda/files/bodoni-moda-latin-ext-500-normal'),
  body: face('jost/files/jost-latin-400-normal'),
  bodyExt: face('jost/files/jost-latin-ext-400-normal'),
  label: face('jost/files/jost-latin-500-normal'),
  mono: face('dm-mono/files/dm-mono-latin-400-normal'),
  hindi: face('noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal'),
} as const;

/** The brand's own colours (kalakar-tokens.css): lac, ink and its lighter steps. */
const LAC = '#6A1525';
const INK = '#1E1715';
const INK_2 = '#3B322E';
const INK_3 = '#6E625A';
const LINE = '#D3C5AE';
/** The brand's mark (brand/logo), drawn in its own 120 × 120 square. */
const MARK =
  'M42 18L42 100C42 82 50 62 66 58C80 55 84 68 72 73C64 76 54 73 52 71C62 77 72 98 88 100C96 101 102 98 106 94';

const DEVANAGARI = /[ऀ-ॿ‌‍]/;
const EXTENDED = /[Ā-ɏḀ-ỿ]/;
type Family = 'title' | 'body';
/**
 * Each Latin face's rise above the line, in thousandths of its size. Every part of a line is hung by
 * it: by its own, smaller one, Devanagari would sit higher than the Latin beside it.
 */
const RISE: Readonly<Record<Family, number>> = { title: 1125, body: 1070 };

/** A line of words cut where it changes script, each part in a face that can draw it. */
export function scriptRuns(
  words: string,
  family: Family,
): readonly { readonly font: keyof typeof FONTS; readonly text: string }[] {
  const runs: { font: keyof typeof FONTS; text: string }[] = [];
  for (const character of words) {
    const last = runs.at(-1);
    // A space belongs to whatever it follows, so a word's own spacing never changes face.
    const font: keyof typeof FONTS =
      last !== undefined && /\s/.test(character)
        ? last.font
        : DEVANAGARI.test(character)
          ? 'hindi'
          : EXTENDED.test(character)
            ? `${family}Ext`
            : family;
    if (last?.font === font) last.text += character;
    else runs.push({ font, text: character });
  }
  return runs;
}

/** The words of a short Markdown text, its marks taken off: a card has paragraphs and lists. */
export function plainParagraphs(markdown: string): readonly string[] {
  return markdown
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}|\n(?=\s*(?:[-*+]|\d+\.)\s)/)
    .map((block) =>
      block
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^\s*(?:[-*+]|\d+\.)\s+/, '• ')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|\*|_|`)(?=\S)(.+?)(?<=\S)\1/g, '$2')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((block) => block !== '');
}

/**
 * The card that goes in a parcel (task 2.13, plan stage 2): A6, the maker and the piece on its face,
 * the craft and how to care for it on its back. Its words are the maker's consented profile and the
 * craft's published text, as the shop shows them; where one is missing, the card leaves it out.
 */
export async function storyCardPdf(
  card: StoryCard,
  { compress = true }: { readonly compress?: boolean } = {},
): Promise<Uint8Array> {
  const margin = 26;
  const doc = new PDFDocument({
    size: 'A6',
    compress,
    margins: { top: margin, bottom: margin, left: margin, right: margin },
    info: { Title: `Kalakar ${card.reference}`, Author: 'Kalakar' },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Uint8Array>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);
  });
  for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, file);
  const width = doc.page.width - 2 * margin;

  const write = (words: string, family: Family, size: number, colour: string, lineGap = 1.5) => {
    const runs = scriptRuns(words, family);
    doc.fontSize(size).fillColor(colour);
    for (const [index, run] of runs.entries()) {
      doc.font(run.font).text(run.text, {
        width,
        lineGap,
        baseline: (-RISE[family] * size) / 1000,
        continued: index < runs.length - 1,
      });
    }
  };
  const label = (words: string) => {
    doc
      .font('label')
      .fontSize(6.5)
      .fillColor(INK_3)
      .text(words.toUpperCase(), { width, characterSpacing: 1.2 })
      .moveDown(0.35);
  };
  const paragraphs = (markdown: string, size: number) => {
    for (const block of plainParagraphs(markdown)) {
      write(block, 'body', size, INK_2);
      doc.moveDown(block.startsWith('•') ? 0.1 : 0.45);
    }
  };
  const rule = () => {
    doc.moveDown(0.5);
    doc
      .moveTo(margin, doc.y)
      .lineTo(margin + width, doc.y)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();
    doc.moveDown(0.8);
  };

  // The face: the mark, the piece, its maker.
  doc
    .save()
    .translate(margin - 5, margin - 4)
    .scale(0.24)
    .translate(-10.5, 2.5)
    .path(MARK)
    .lineWidth(12)
    .lineCap('round')
    .lineJoin('round')
    .strokeColor(LAC)
    .stroke()
    .restore();
  doc.y = margin + 34;
  write(card.title ?? card.craft?.name ?? 'Kalakar', 'title', 17, INK, 0);
  if (card.title !== null && card.craft !== null) {
    doc.moveDown(0.2);
    write(card.craft.name, 'body', 9, LAC);
  }
  if (card.maker !== null) {
    rule();
    label('Made by');
    write(card.maker.name, 'title', 13, INK, 0);
    if (card.maker.village !== null) write(card.maker.village, 'body', 8.5, INK_3);
    if (card.maker.story !== null) {
      doc.moveDown(0.6);
      paragraphs(card.maker.story, 8.5);
    }
  }
  if (card.sample) {
    doc.moveDown(0.6);
    write('Sample card. Not for a real parcel.', 'body', 8, LAC);
  }

  // The back: the craft, its care, and the piece's own certificate.
  doc.addPage();
  if (card.craft !== null && card.craft.about !== null) {
    label(card.craft.name);
    paragraphs(card.craft.about, 8.5);
    rule();
  }
  if (card.care !== null) {
    label('Caring for it');
    paragraphs(card.care, 8.5);
    rule();
  }
  label('This piece’s certificate');
  doc
    .font('mono')
    .fontSize(11)
    .fillColor(INK)
    .text(
      `${card.reference.slice(0, 4)} ${card.reference.slice(4, 8)} ${card.reference.slice(8)}`,
      {
        width,
      },
    );
  if (card.certificate !== null) {
    const side = 70;
    // Never cut across the foot of the card: a code in two halves reads as none.
    if (doc.y + 6 + side > doc.page.height - margin) doc.addPage();
    const { data, size } = encode(card.certificate, { ecc: 'M', border: 0 });
    const [top, cell] = [doc.y + 6, side / size];
    doc.fillColor(INK);
    for (const [y, row] of data.entries()) {
      for (const [x, dark] of row.entries()) {
        if (dark) doc.rect(margin + x * cell, top + y * cell, cell + 0.02, cell + 0.02);
      }
    }
    doc.fill();
  }
  doc.end();
  return done;
}
