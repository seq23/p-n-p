// The customer's copy of what they agreed to, as a PDF. It is drawn only from the agreement row's
// snapshot (agreement.mjs snapshotOf), so an invoice edited afterwards does not change it.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { money, lineTotal } from './util.mjs';
import { winAnsi, wrapText } from './pdf.mjs';
import { dollars } from './pay-steps.mjs';

const INK = rgb(0.23, 0.19, 0.16);
const MUTED = rgb(0.37, 0.32, 0.28);
const ACCENT = rgb(0.72, 0.37, 0.25);
const PAGE = { w: 612, h: 792, margin: 48 };

export async function renderAgreementPdf(snap, { name, when }) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Agreement for invoice ${snap.number}`);
  doc.setAuthor('Porch & Party');
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRomanBold);
  const left = PAGE.margin; const right = PAGE.w - PAGE.margin; const width = right - left;
  let page = doc.addPage([PAGE.w, PAGE.h]);
  let y = PAGE.h - PAGE.margin;
  const ensure = (h) => { if (y - h < PAGE.margin) { page = doc.addPage([PAGE.w, PAGE.h]); y = PAGE.h - PAGE.margin; } };
  // One paragraph; newlines are kept, long words are cut to fit.
  const para = (s, { font = sans, size = 10.5, color = INK, gap = 0 } = {}) => {
    for (const hard of String(s || '').split('\n')) {
      for (const row of wrapText(hard, font, size, width)) {
        ensure(size + 4);
        page.drawText(row, { x: left, y: y - size, size, font, color });
        y -= size + 4;
      }
    }
    y -= gap;
  };
  const amountRow = (label, cents, font = sans) => {
    const amount = winAnsi(money(cents));
    const rows = wrapText(label, font, 10.5, width - 90);
    ensure(rows.length * 14.5);
    page.drawText(amount, { x: right - font.widthOfTextAtSize(amount, 10.5), y: y - 10.5, size: 10.5, font, color: INK });
    for (const row of rows) { page.drawText(row, { x: left, y: y - 10.5, size: 10.5, font, color: INK }); y -= 14.5; }
  };

  para('Porch & Party', { font: serif, size: 24 });
  para(`Invoice ${snap.number}`, { font: bold, size: 10, color: ACCENT, gap: 8 });
  para(`Agreed by ${name} on ${when} (Memphis time).`, { font: bold, size: 11.5, gap: 12 });

  para('What you are getting', { font: bold, size: 11, gap: 3 });
  for (const l of snap.lines) {
    amountRow(`${l.qty > 1 ? `${l.qty} x ` : ''}${l.description}`, lineTotal(l));
    if (l.note) para(l.note, { size: 9, color: MUTED });
    if (l.refundable) para('Refundable damage deposit', { size: 9, color: MUTED });
  }
  y -= 4;
  amountRow('Total', snap.facts.total, bold);
  y -= 8;
  if (snap.notes) para(snap.notes, { size: 9.5, color: MUTED, gap: 8 });

  para('How you pay', { font: bold, size: 11, gap: 3 });
  for (const s of snap.steps) para(`${s.label}: ${dollars(s.cents)}`);
  y -= 10;

  for (const s of snap.sections) {
    ensure(48);
    para(s.title, { font: bold, size: 11, gap: 2 });
    para(s.text, { gap: 8 });
  }
  ensure(40);
  para(snap.consent, { font: bold, gap: 4 });
  return doc.save();
}
