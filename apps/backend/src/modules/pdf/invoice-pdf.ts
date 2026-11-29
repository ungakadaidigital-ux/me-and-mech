import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import { formatInr } from '@me-and-mech/shared';
import type { Workshop, Invoice, InvoiceLineItem } from '@me-and-mech/shared';

/**
 * PKG-046 — Tamil PDF Invoice Generation.
 *
 * Standard PDF libraries don't render Tamil Unicode without an embedded
 * font. The Noto Sans Tamil TTF files live in apps/backend/assets/fonts/
 * (NotoSansTamil-Regular.ttf and NotoSansTamil-Bold.ttf, SIL OFL 1.1).
 * PDFKit loads them lazily, so a missing file fails at the first PDF
 * generation, not at startup.
 *
 * Layout uses a manual y cursor, so page breaks must be handled explicitly:
 * every block calls ensureSpace() first. The footer is drawn on every page
 * at the very end (bufferPages) so it can never collide with content.
 */

const FONT_DIR = path.join(__dirname, '../../../assets/fonts');
const FONT_REGULAR = path.join(FONT_DIR, 'NotoSansTamil-Regular.ttf');
const FONT_BOLD = path.join(FONT_DIR, 'NotoSansTamil-Bold.ttf');

const BRAND_ORANGE = '#FF6B00';
const TEXT_DARK = '#1A1A1A';
const FOOTER_RESERVE = 62; // points kept free at the bottom of every page for the footer

interface InvoicePdfInput {
  workshop: Workshop;
  invoice: Invoice;
  lineItems: InvoiceLineItem[];
  customerName: string;
  customerPhone: string;
  vehicleNumber: string;
}

// Money is summed in integer paise, never floating-point rupees.
const toPaise = (value: string | number): number => Math.round(Number(value) * 100);
const fromPaise = (paise: number): string => (paise / 100).toFixed(2);

function resolveQrPaymentAmount(params: {
  paymentStatus?: string;
  totalPaise: number;
  paidAmountRaw?: string | number | null;
  balanceAmountRaw?: string | number | null;
}): { showQr: boolean; amountPaise: number } {
  const status = (params.paymentStatus || 'PENDING').toUpperCase();

  if (status === 'PAID') {
    return { showQr: false, amountPaise: 0 };
  }

  if (status === 'PARTIALLY_PAID') {
    const explicitBalance =
      params.balanceAmountRaw !== undefined && params.balanceAmountRaw !== null
        ? toPaise(params.balanceAmountRaw)
        : null;

    const paidPaise =
      params.paidAmountRaw !== undefined && params.paidAmountRaw !== null
        ? toPaise(params.paidAmountRaw)
        : 0;

    const remainingPaise =
      explicitBalance !== null
        ? Math.max(0, explicitBalance)
        : Math.max(0, params.totalPaise - paidPaise);

    return remainingPaise > 0
      ? { showQr: true, amountPaise: remainingPaise }
      : { showQr: false, amountPaise: 0 };
  }

  return params.totalPaise > 0
    ? { showQr: true, amountPaise: params.totalPaise }
    : { showQr: false, amountPaise: 0 };
}

export async function generateInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  const { workshop, invoice, lineItems, customerName, customerPhone, vehicleNumber } = input;

  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
  doc.registerFont('Tamil', FONT_REGULAR);
  doc.registerFont('Tamil-Bold', FONT_BOLD);

  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  doc.pipe(stream);

  let y = 110;
  const col = { desc: 40, qty: 320, rate: 380, amount: 460 };

  const newPage = (): void => {
    doc.addPage();
    doc.fillColor(TEXT_DARK);
    y = 40;
  };

  /** Starts a new page if `needed` points don't fit. Returns true if it did. */
  const ensureSpace = (needed: number): boolean => {
    if (y + needed <= doc.page.height - FOOTER_RESERVE) return false;
    newPage();
    return true;
  };

  const drawTableHeader = (top: number): void => {
    doc.font('Tamil-Bold').fontSize(10).fillColor(TEXT_DARK);
    doc.text('விவரம்', col.desc, top);
    doc.text('எண்', col.qty, top);
    doc.text('விலை', col.rate, top);
    doc.text('தொகை', col.amount, top);
    doc.moveTo(40, top + 16).lineTo(555, top + 16).strokeColor('#E0E0E0').stroke();
  };

  // --- Header (page 1 only) ---
  doc.rect(0, 0, doc.page.width, 90).fill(BRAND_ORANGE);
  doc.fillColor('#FFFFFF').font('Tamil-Bold').fontSize(18).text(workshop.shopName, 40, 24);
  doc.font('Tamil').fontSize(10);
  doc.text(workshop.address ?? '', 40, 48);
  doc.text(
    `${workshop.phone}${workshop.gstNumber ? '  |  ஜிஎஸ்டி (GST): ' + workshop.gstNumber : ''}`,
    40,
    64
  );

  doc.fillColor(TEXT_DARK);

  // --- Bill To ---
  doc.font('Tamil-Bold').fontSize(11).text('வாடிக்கையாளர் விவரம்', 40, y);
  y += 16;
  doc.font('Tamil').fontSize(10);
  doc.text(`பெயர்: ${customerName}`, 40, y);
  y += 14;
  doc.text(`கைபேசி: ${customerPhone}`, 40, y);
  y += 14;
  doc.text(`வாகன எண்: ${vehicleNumber}`, 40, y);
  y += 14;
  doc.font('Tamil-Bold').text(`பில் எண்: ${invoice.invoiceNumber}`, 300, y - 42);
  doc.font('Tamil').text(
    `தேதி: ${new Date(invoice.createdAt).toLocaleDateString('en-IN')}`,
    300,
    y - 28
  );
  y += 20;

  // --- Line items table ---
  drawTableHeader(y);
  y += 24;

  let subtotalPaise = 0;
  lineItems.forEach((item, i) => {
    const amountPaise = toPaise(item.amount ?? Number(item.rate) * item.quantity);
    subtotalPaise += amountPaise;

    // Long descriptions wrap, so the row height follows the text height.
    doc.font('Tamil').fontSize(9);
    const rowHeight = Math.max(
      20,
      Math.ceil(doc.heightOfString(item.description, { width: 260 })) + 8
    );

    if (ensureSpace(rowHeight + 16)) {
      doc.font('Tamil').fontSize(8).fillColor('#999999');
      doc.text(`பில் எண்: ${invoice.invoiceNumber} (தொடர்ச்சி)`, 40, y);
      doc.fillColor(TEXT_DARK);
      drawTableHeader(y + 16);
      y += 16 + 24;
    }

    if (i % 2 === 1) doc.rect(40, y - 4, 515, rowHeight).fill('#FAFAFA').fillColor(TEXT_DARK);
    doc.font('Tamil').fontSize(9);
    doc.text(item.description, col.desc, y, { width: 260 });
    doc.text(String(item.quantity), col.qty, y);
    doc.text(formatInr(item.rate), col.rate, y);
    doc.text(formatInr(fromPaise(amountPaise)), col.amount, y);
    y += rowHeight;
  });

  // --- Totals (kept together; GST rows only if the workshop has a GST number) ---
  const gstPaise = toPaise(invoice.gstAmount ?? 0);
  const showGst = Boolean(workshop.gstNumber) && gstPaise > 0;
  ensureSpace(10 + 12 + (showGst ? 48 : 0) + 30);

  y += 10;
  doc.moveTo(40, y).lineTo(555, y).strokeColor('#E0E0E0').stroke();
  y += 12;

  if (showGst) {
    const cgstPaise = Math.floor(gstPaise / 2);
    const sgstPaise = gstPaise - cgstPaise;
    doc.font('Tamil').fontSize(10);
    doc.text(`கூட்டுத்தொகை: ${formatInr(fromPaise(subtotalPaise))}`, 380, y);
    y += 16;
    doc.text(`சிஜிஎஸ்டி (CGST 9%): ${formatInr(fromPaise(cgstPaise))}`, 380, y);
    y += 16;
    doc.text(`எஸ்ஜிஎஸ்டி (SGST 9%): ${formatInr(fromPaise(sgstPaise))}`, 380, y);
    y += 16;
  }

  const totalPaise = subtotalPaise + gstPaise;

  // Payment status badge on the same row as the grand total.
  const statusColor =
    invoice.paymentStatus === 'PAID'
      ? '#27AE60'
      : invoice.paymentStatus === 'PARTIALLY_PAID'
        ? '#3B82F6'
        : '#F39C12';
  const statusLabel =
    invoice.paymentStatus === 'PAID'
      ? 'செலுத்தப்பட்டது ✓'
      : invoice.paymentStatus === 'PARTIALLY_PAID'
        ? 'பகுதி செலுத்தப்பட்டது'
        : 'நிலுவை';
  doc.rect(40, y - 2, 140, 24).fill(statusColor);
  doc
    .fillColor('#FFFFFF')
    .font('Tamil-Bold')
    .fontSize(10)
    .text(statusLabel, 40, y + 5, { width: 140, align: 'center' });
  doc.fillColor(TEXT_DARK);

  doc.font('Tamil-Bold').fontSize(13);
  doc.text(`மொத்தம்: ${formatInr(fromPaise(totalPaise))}`, 380, y);
  y += 40;

  // --- UPI QR code — hidden when PAID; uses remaining balance when PARTIALLY_PAID ---
  const invoiceRecord = invoice as unknown as Record<string, unknown>;
  const paidAmountRaw = (invoiceRecord.paidAmount ?? invoiceRecord.paid_amount ?? null) as
    | string
    | number
    | null;
  const balanceAmountRaw = (invoiceRecord.balanceAmount ??
    invoiceRecord.balance_amount ??
    invoiceRecord.dueAmount ??
    invoiceRecord.due_amount ??
    null) as string | number | null;

  const qrDecision = resolveQrPaymentAmount({
    paymentStatus: invoice.paymentStatus,
    totalPaise,
    paidAmountRaw,
    balanceAmountRaw,
  });

  if (workshop.upiId && qrDecision.showQr) {
    ensureSpace(130);
    const qrAmountStr = fromPaise(qrDecision.amountPaise);
    const upiUri = `upi://pay?pa=${encodeURIComponent(workshop.upiId)}&pn=${encodeURIComponent(workshop.shopName)}&am=${qrAmountStr}&cu=INR`;
    const qrDataUrl = await QRCode.toDataURL(upiUri, { width: 120, margin: 1 });
    const qrBuffer = Buffer.from(qrDataUrl.split(',')[1], 'base64');
    doc.image(qrBuffer, 400, y, { width: 100 });
    doc
      .font('Tamil')
      .fontSize(9)
      .fillColor(TEXT_DARK)
      .text(
        invoice.paymentStatus === 'PARTIALLY_PAID'
          ? `மீதத் தொகை (${formatInr(qrAmountStr)}) QR ஸ்கேன்`
          : 'UPI மூலம் ஸ்கேன் செய்து செலுத்தவும்',
        380,
        y + 104,
        { width: 175, align: 'center' }
      );
  }

  // --- Footer on every page (drawn last, with the bottom margin lifted so
  //     PDFKit never auto-adds a page for it) ---
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('Tamil-Bold')
      .fontSize(11)
      .fillColor(BRAND_ORANGE)
      .text('நன்றி', 40, doc.page.height - 56, { align: 'center', width: 515 });
    doc
      .font('Tamil')
      .fontSize(8)
      .fillColor('#999999')
      .text(`Powered by Me & Mech  |  ${i + 1} / ${range.count}`, 40, doc.page.height - 40, {
        align: 'center',
        width: 515,
      });
    doc.page.margins.bottom = savedBottom;
  }

  doc.end();

  return new Promise((resolve, reject) => {
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}
