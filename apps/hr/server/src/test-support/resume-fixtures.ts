/**
 * Test fixtures for the résumé-parse pipeline (PRE.3). Builds REAL, minimal PDF and DOCX buffers with
 * extractable text so the extraction path (pdf-parse / mammoth) is exercised for real in tests — no
 * mocking of the parsers themselves. Kept in test-support so both the service and route tests share it.
 */
import JSZip from 'jszip';

/** The text embedded in both fixtures — long enough to clear the 30-char minimum. */
export const FIXTURE_RESUME_TEXT =
  'Priya Sharma. Machine Learning Engineer at Acme Robotics. Skills: Python, React, TypeScript, ROS2. ' +
  'Education: BTech Computer Science, IIT Bombay. https://github.com/priya';

/** A hand-built single-page PDF whose content stream draws FIXTURE_RESUME_TEXT. */
export function makePdfBuffer(text = FIXTURE_RESUME_TEXT): Buffer {
  const escaped = text.replace(/([()\\])/g, '\\$1');
  const stream = `BT /F1 12 Tf 40 740 Td (${escaped}) Tj ET`;
  const pdf =
    '%PDF-1.4\n' +
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R' +
    '/Resources<</Font<</F1 5 0 R>>>>>>endobj\n' +
    `4 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj\n` +
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n' +
    'xref\n0 6\n0000000000 65535 f \n' +
    'trailer<</Root 1 0 R/Size 6>>\nstartxref\n0\n%%EOF';
  return Buffer.from(pdf, 'latin1');
}

/** A real minimal .docx (OOXML zip) containing FIXTURE_RESUME_TEXT as one paragraph. */
export async function makeDocxBuffer(text = FIXTURE_RESUME_TEXT): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body><w:p><w:r><w:t xml:space="preserve">${escaped}</w:t></w:r></w:p></w:body>` +
      '</w:document>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

export const PDF_MIME = 'application/pdf';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
