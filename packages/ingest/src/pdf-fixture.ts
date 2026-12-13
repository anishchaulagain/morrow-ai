/**
 * A PDF assembled byte by byte, for tests.
 *
 * The unit tests state a matrix and assert a rectangle, which proves the
 * arithmetic but not the assumption underneath it — that pdf.js hands over the
 * matrix this code thinks it does. Only a genuine parse can establish that, and
 * it is the assumption most likely to break under a pdf.js upgrade.
 *
 * Generating the file rather than committing a binary keeps the fixture
 * readable: a failing test can be understood by reading the page contents here,
 * and a new case costs a line rather than a new opaque artefact in the repo.
 */

/** One line of text: what it says, and where its baseline sits in PDF points. */
export type FixtureLine = readonly [text: string, x: number, y: number];

function escapePdfString(text: string): string {
  return text.replace(/([\\()])/g, '\\$1');
}

/** A US-Letter document in Helvetica, one object per page plus its content. */
export function buildPdf(pages: readonly (readonly FixtureLine[])[], title?: string): Uint8Array {
  const fontNumber = 3;
  const pageNumbers = pages.map((_, i) => 4 + i * 2);
  const contentNumbers = pages.map((_, i) => 5 + i * 2);

  const objects: string[] = [];
  objects[0] = '<</Type/Catalog/Pages 2 0 R>>';
  objects[1] = `<</Type/Pages/Kids[${pageNumbers.map((n) => `${n} 0 R`).join(' ')}]/Count ${pages.length}>>`;
  objects[2] = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>';

  pages.forEach((lines, i) => {
    const content =
      'BT /F1 12 Tf\n' +
      lines.map(([text, x, y]) => `1 0 0 1 ${x} ${y} Tm (${escapePdfString(text)}) Tj`).join('\n') +
      '\nET\n';

    objects[(pageNumbers[i] ?? 0) - 1] =
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]` +
      `/Resources<</Font<</F1 ${fontNumber} 0 R>>>>/Contents ${contentNumbers[i]} 0 R>>`;
    objects[(contentNumbers[i] ?? 0) - 1] =
      `<</Length ${content.length}>>\nstream\n${content}endstream`;
  });

  let infoNumber: number | undefined;
  if (title !== undefined) {
    infoNumber = objects.length + 1;
    objects[infoNumber - 1] = `<</Title (${escapePdfString(title)})>>`;
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];

  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf +=
    `trailer\n<</Size ${objects.length + 1}/Root 1 0 R` +
    `${infoNumber === undefined ? '' : `/Info ${infoNumber} 0 R`}>>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;

  // latin1 keeps one byte per character, so the xref offsets computed above
  // from string length stay correct in the encoded file.
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

/** A two-line invoice, the running example across the ingest tests. */
export const INVOICE: readonly FixtureLine[] = [
  ['Invoice 4471', 72, 720],
  ['Total due: $1,240.50', 72, 700],
];
