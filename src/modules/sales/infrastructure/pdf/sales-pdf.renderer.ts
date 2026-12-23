import { Injectable } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import PDFDocument from 'pdfkit';
import { ShowCategory } from '@modules/animals/domain/animal-age';
import type { CertificateFarm } from '@modules/animals/application/ports/animal-certificate-renderer.interface';
import {
  GENETIC_CATEGORY_LABEL,
  SEX_LABEL,
  SPECIES_LABEL,
} from '@modules/animals/infrastructure/certificates/certificate-labels';
import type { ExchangeRateView } from '@modules/exchange-rates/application/exchange-rates.service';
import { Currency, convert } from '@modules/exchange-rates/domain/currency';
import type {
  CustomerView,
  OfferRow,
  OfferView,
  PaymentRow,
  SaleLineRow,
  SaleRow,
} from '../../application/sales.views';
import {
  PAYMENT_METHOD_LABEL,
  SALE_CHANNEL_LABEL,
  formatMoney,
  formatRate,
  fromCents,
  toCents,
} from '../../domain/sale-rules';
import { amountInWords } from '../../domain/amount-in-words';
import {
  CustomerDocumentType,
  InstallmentStatus,
  PaymentKind,
  SaleChannel,
} from '../../domain/sales.enums';
import type { InstallmentState } from '../../domain/credit-rules';

type Doc = PDFKit.PDFDocument;

export interface ReceiptData {
  farm: CertificateFarm;
  sale: SaleRow;
  customer: CustomerView;
  lines: SaleLineRow[];
  payment: PaymentRow;
  /** Lo que queda por pagar después de este recibo (negativo: a favor del cliente). */
  balance: number;
  /** Cuotas de una venta a crédito, a la fecha del recibo. */
  installments: InstallmentState[];
}

export type CatalogAnimal = Pick<
  OfferView,
  'age' | 'lastWeight' | 'adjustedWeights'
> & { row: OfferRow };

export interface CatalogData {
  farm: CertificateFarm;
  title: string | null;
  date: string;
  showPrices: boolean;
  /** Para el equivalente en Bs de los precios en dólares. */
  rate: Pick<ExchangeRateView, 'date' | 'rate'> | null;
  animals: CatalogAnimal[];
  photos: Map<string, Buffer>;
}

const COLOR = {
  green: '#123f22',
  gold: '#c9a227',
  panel: '#f2eee3',
  text: '#111111',
  muted: '#5c5a52',
  border: '#cfc8b4',
  void: '#b91c1c',
};

const FONT = { regular: 'Times-Roman', bold: 'Times-Bold' };
const EMPTY = '—';

export const SHOW_CATEGORY_LABEL: Record<ShowCategory, string> = {
  [ShowCategory.PRE_SHOW]: 'Pre-pista',
  [ShowCategory.FUTURE_JUNIOR]: 'Futuro menor',
  [ShowCategory.FUTURE_SENIOR]: 'Futuro mayor',
  [ShowCategory.JUNIOR]: 'Borrego (joven menor)',
  [ShowCategory.YOUNG]: 'Joven',
  [ShowCategory.ADULT]: 'Adulto',
  [ShowCategory.SENIOR]: 'Adulto mayor',
};

const DOCUMENT_LABEL: Record<CustomerDocumentType, string> = {
  [CustomerDocumentType.CI]: 'CI',
  [CustomerDocumentType.NIT]: 'NIT',
  [CustomerDocumentType.OTHER]: 'Documento',
};

/** Tarjetas del catálogo. */
const CARD = { perPage: 4, height: 166, gap: 9, top: 92, photo: 146 };
const MARGIN = 36;

let logo: Buffer | null = null;
/** El logo es el mismo del certificado. */
const farmLogo = () =>
  (logo ??= readFileSync(
    join(
      __dirname,
      '../../../animals/infrastructure/certificates/assets/logo.png',
    ),
  ));

/** Recibo de pago y catálogo de venta. */
@Injectable()
export class SalesPdfRenderer {
  receipt(data: ReceiptData): Promise<Buffer> {
    const number = receiptNumber(data.payment.receiptNumber);
    return build(
      { size: 'A5', layout: 'landscape', title: `Recibo ${number}` },
      data.farm,
      (doc) => writeReceipt(doc, data),
    );
  }

  catalog(data: CatalogData): Promise<Buffer> {
    return build(
      { size: 'A4', layout: 'portrait', title: data.title ?? 'Catálogo' },
      data.farm,
      (doc) => writeCatalog(doc, data),
    );
  }
}

function build(
  options: { size: string; layout: 'portrait' | 'landscape'; title: string },
  farm: CertificateFarm,
  write: (doc: Doc) => void,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: options.size,
    layout: options.layout,
    // Todo se ubica con coordenadas: sin márgenes, pdfkit no agrega páginas.
    margin: 0,
    bufferPages: true,
    info: { Title: options.title, Author: farm.name },
  });
  const done = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  write(doc);
  doc.end();
  return done;
}

// ---------- Recibo ----------

function writeReceipt(doc: Doc, data: ReceiptData): void {
  const { farm, sale, customer, payment, lines } = data;
  const refund = payment.kind === PaymentKind.REFUND;
  const width = doc.page.width;
  const right = width - MARGIN;
  const inner = width - MARGIN * 2;

  doc.image(farmLogo(), MARGIN, 18, { width: 84 });
  text(doc, farm.name.toUpperCase(), 132, 26, {
    size: 14,
    bold: true,
    color: COLOR.green,
  });
  text(doc, [farm.locality, farm.region].filter(Boolean).join(', '), 132, 44, {
    size: 9,
    color: COLOR.muted,
  });
  if (farm.phone) {
    text(doc, `Tel. ${farm.phone}`, 132, 56, { size: 9, color: COLOR.muted });
  }
  text(doc, refund ? 'DEVOLUCIÓN' : 'RECIBO DE PAGO', right - 200, 26, {
    size: 15,
    bold: true,
    color: COLOR.green,
    width: 200,
    align: 'right',
  });
  text(doc, `N.º ${receiptNumber(payment.receiptNumber)}`, right - 200, 45, {
    size: 13,
    bold: true,
    color: COLOR.void,
    width: 200,
    align: 'right',
  });
  text(doc, `Fecha: ${formatDate(payment.paidOn)}`, right - 200, 62, {
    size: 10,
    width: 200,
    align: 'right',
  });
  doc
    .lineWidth(1.5)
    .strokeColor(COLOR.gold)
    .moveTo(MARGIN, 86)
    .lineTo(right, 86)
    .stroke();

  // Monto
  doc
    .roundedRect(right - 150, 98, 150, 34, 4)
    .fillAndStroke(COLOR.panel, COLOR.border);
  text(doc, formatMoney(payment.amount, payment.currency), right - 146, 107, {
    size: 16,
    bold: true,
    width: 142,
    align: 'center',
  });

  const document =
    customer.documentType && customer.documentNumber
      ? ` (${DOCUMENT_LABEL[customer.documentType]} ${customer.documentNumber})`
      : '';
  const animals = lines
    .map(({ animal }) => [animal.earTag, animal.name].filter(Boolean).join(' '))
    .join(', ');
  const rows: [string, string, number][] = [
    [refund ? 'Entregué a:' : 'Recibí de:', `${customer.name}${document}`, 14],
    ['La suma de:', amountInWords(payment.amount, payment.currency), 28],
    [
      'Por concepto de:',
      `${refund ? 'Devolución de dinero de la venta' : 'Venta'} N.º ${sale.number} del ${formatDate(sale.soldOn)}${
        sale.channel === SaleChannel.DIRECT
          ? ''
          : ` (${SALE_CHANNEL_LABEL[sale.channel]}: ${sale.eventName})`
      }: ${lines.length === 1 ? '1 animal' : `${lines.length} animales`} — ${animals}`,
      42,
    ],
    [
      'Forma de pago:',
      `${PAYMENT_METHOD_LABEL[payment.method]}${payment.reference ? ` (${payment.reference})` : ''}`,
      14,
    ],
  ];
  let y = 104;
  rows.forEach(([label, value, height], i) => {
    // Las dos primeras líneas comparten el alto con el recuadro del monto.
    const valueWidth = i === 0 ? inner - 100 - 162 : inner - 100;
    text(doc, label, MARGIN, y, { size: 11, bold: true });
    text(doc, value, MARGIN + 100, y, { size: 11, width: valueWidth, height });
    y += i === 0 ? 38 : height + 8;
  });

  // Estado de cuenta de la venta
  const boxY = 262;
  const third = inner / 3;
  doc
    .roundedRect(MARGIN, boxY, inner, 40, 4)
    .fillAndStroke(COLOR.panel, COLOR.border);
  (
    [
      ['Total de la venta', sale.total],
      [refund ? 'Devuelto' : 'Este pago', payment.appliedAmount],
      data.balance < 0
        ? ['Saldo a favor del cliente', -data.balance]
        : ['Saldo pendiente', data.balance],
    ] as [string, number][]
  ).forEach(([label, amount], i) => {
    const x = MARGIN + third * i;
    text(doc, label, x, boxY + 7, {
      size: 9,
      color: COLOR.muted,
      width: third,
      align: 'center',
    });
    text(doc, formatMoney(amount, sale.currency), x, boxY + 19, {
      size: 12,
      bold: true,
      width: third,
      align: 'center',
    });
  });

  const notes: string[] = [];
  if (payment.exchangeRate !== null) {
    notes.push(
      `Tipo de cambio${sale.isCredit ? ' (crédito, sin pasar el del contrato)' : ` del ${formatDate(payment.paidOn)}`}: Bs ${formatRate(payment.exchangeRate)} por dólar. ${formatMoney(payment.amount, payment.currency)} equivalen a ${formatMoney(payment.appliedAmount, sale.currency)}.`,
    );
  }
  if (payment.discount > 0) {
    notes.push(
      `Descuento en este pago: ${formatMoney(payment.discount, sale.currency)} (ya descontado del saldo).`,
    );
  }
  const pending = data.installments.filter(
    (i) => i.number > 0 && i.pending > 0,
  );
  // Las cuotas que una devolución dejó en 0 no cuentan.
  const plan = data.installments.filter(
    (i) => i.number > 0 && i.status !== InstallmentStatus.CANCELLED,
  );
  if (plan.length > 0) {
    const next = pending[0];
    const overdue = pending.filter(
      (i) => i.status === InstallmentStatus.OVERDUE,
    );
    const owed = (i: { pending: number }) =>
      formatMoney(i.pending, sale.currency);
    const detail =
      overdue.length > 0
        ? `; ${overdue.length === 1 ? 'cuota vencida' : `${overdue.length} cuotas vencidas`} desde el ${formatDate(overdue[0].dueOn)}, por ${formatMoney(
            fromCents(overdue.reduce((sum, i) => sum + toCents(i.pending), 0)),
            sale.currency,
          )}`
        : next
          ? `; próxima: ${formatDate(next.dueOn)} por ${owed(next)}`
          : '';
    notes.push(
      `Plan de pagos: ${plan.length - pending.length} de ${plan.length} cuotas pagadas${detail}.`,
    );
  }
  notes.forEach((note, i) =>
    text(doc, note, MARGIN, boxY + 46 + i * 12, {
      size: 9,
      color: COLOR.muted,
      width: inner,
      height: 11,
    }),
  );

  // Firmas
  const signY = 368;
  (['Entregué conforme', 'Recibí conforme'] as const).forEach((label, i) => {
    const x = MARGIN + 30 + i * (inner / 2);
    const lineWidth = inner / 2 - 60;
    doc
      .lineWidth(0.8)
      .strokeColor(COLOR.text)
      .moveTo(x, signY)
      .lineTo(x + lineWidth, signY)
      .stroke();
    text(doc, label, x, signY + 5, {
      size: 9,
      width: lineWidth,
      align: 'center',
    });
    // En una devolución de dinero la cabaña entrega y el cliente recibe.
    const signer = (i === 0) !== refund ? customer.name : farm.name;
    text(doc, signer, x, signY + 16, {
      size: 9,
      color: COLOR.muted,
      width: lineWidth,
      height: 11,
      align: 'center',
    });
  });

  if (payment.voidedAt) {
    doc.save();
    doc.rotate(-22, { origin: [width / 2, doc.page.height / 2] });
    doc.fillOpacity(0.28);
    text(doc, 'ANULADO', 0, doc.page.height / 2 - 48, {
      size: 96,
      bold: true,
      color: COLOR.void,
      width,
      align: 'center',
    });
    doc.restore();
    text(doc, `Pago anulado: ${payment.voidReason}`, MARGIN, 338, {
      size: 9,
      color: COLOR.void,
      width: inner,
      height: 11,
    });
  }
}

// ---------- Catálogo ----------

function writeCatalog(doc: Doc, data: CatalogData): void {
  data.animals.forEach((animal, i) => {
    const slot = i % CARD.perPage;
    if (slot === 0) {
      if (i > 0) doc.addPage();
      catalogHeader(doc, data);
    }
    catalogCard(
      doc,
      data,
      animal,
      CARD.top + slot * (CARD.height + CARD.gap),
      i + 1,
    );
  });

  const hasDollars = data.animals.some((a) => a.row.currency === Currency.USD);
  const rateNote =
    data.showPrices && data.rate && hasDollars
      ? `Precios en Bs de referencia: Bs ${formatRate(data.rate.rate)} por dólar (${formatDate(data.rate.date)}).`
      : null;
  const { count } = doc.bufferedPageRange();
  for (let page = 0; page < count; page++) {
    doc.switchToPage(page);
    const footer = [
      data.farm.name,
      data.farm.phone && `Tel. ${data.farm.phone}`,
      data.farm.locality,
    ]
      .filter(Boolean)
      .join('  ·  ');
    if (rateNote) {
      text(doc, rateNote, MARGIN, 795, { size: 9, color: COLOR.muted });
    }
    text(doc, footer, MARGIN, 808, { size: 9, color: COLOR.muted });
    text(doc, `Página ${page + 1} de ${count}`, MARGIN, 808, {
      size: 9,
      color: COLOR.muted,
      width: doc.page.width - MARGIN * 2,
      align: 'right',
    });
  }
}

function catalogHeader(doc: Doc, data: CatalogData): void {
  const right = doc.page.width - MARGIN;
  doc.image(farmLogo(), MARGIN, 14, { width: 82 });
  text(
    doc,
    (data.title ?? 'Catálogo de reproductores').toUpperCase(),
    130,
    26,
    {
      size: 16,
      bold: true,
      color: COLOR.green,
      width: right - 130,
      height: 20,
    },
  );
  text(
    doc,
    `${data.farm.name}  ·  ${formatDate(data.date)}  ·  ${data.animals.length} ${data.animals.length === 1 ? 'animal' : 'animales'}`,
    130,
    48,
    { size: 10, color: COLOR.muted },
  );
  doc
    .lineWidth(1.5)
    .strokeColor(COLOR.gold)
    .moveTo(MARGIN, 82)
    .lineTo(right, 82)
    .stroke();
}

function catalogCard(
  doc: Doc,
  data: CatalogData,
  item: CatalogAnimal,
  top: number,
  position: number,
): void {
  const { animal, dam, sire, reservation, currency, listPrice, notes } =
    item.row;
  const width = doc.page.width - MARGIN * 2;
  doc
    .roundedRect(MARGIN, top, width, CARD.height, 5)
    .lineWidth(0.8)
    .fillAndStroke('#ffffff', COLOR.border);

  // Foto
  const photoX = MARGIN + 10;
  const photoY = top + 10;
  const photo = data.photos.get(animal.id);
  doc.save();
  doc.roundedRect(photoX, photoY, CARD.photo, CARD.photo, 4).clip();
  doc.rect(photoX, photoY, CARD.photo, CARD.photo).fill(COLOR.panel);
  if (photo) {
    // Entera, sin recortar: en un catálogo se tiene que ver todo el animal.
    doc.image(photo, photoX, photoY, {
      fit: [CARD.photo, CARD.photo],
      align: 'center',
      valign: 'center',
    });
  }
  doc.restore();
  if (!photo) {
    text(doc, 'Sin foto', photoX, photoY + 66, {
      size: 10,
      color: COLOR.muted,
      width: CARD.photo,
      align: 'center',
    });
  }

  // Título
  const x = photoX + CARD.photo + 14;
  const right = MARGIN + width - 12;
  const priceWidth = data.showPrices ? 120 : 0;
  const title =
    [animal.earTag, animal.name].filter(Boolean).join(' · ') || EMPTY;
  text(doc, `${position}. ${title}`, x, top + 11, {
    size: 13,
    bold: true,
    color: COLOR.green,
    width: right - x - priceWidth,
    height: 16,
  });
  text(
    doc,
    `${SPECIES_LABEL[animal.species]} ${animal.breed} · ${SEX_LABEL[animal.sex]}`,
    x,
    top + 28,
    { size: 10, color: COLOR.muted, width: right - x - priceWidth, height: 12 },
  );
  // En dólares: debajo, el equivalente referencial en Bs.
  const rate =
    data.showPrices && currency === Currency.USD ? data.rate?.rate : undefined;
  if (rate) {
    const bs = convert(listPrice, currency, Currency.BOB, rate);
    text(
      doc,
      `Ref. ${formatMoney(bs, Currency.BOB)}`,
      right - priceWidth,
      top + 27,
      { size: 9, color: COLOR.muted, width: priceWidth, align: 'right' },
    );
  }
  if (data.showPrices) {
    text(doc, formatMoney(listPrice, currency), right - priceWidth, top + 11, {
      size: 13,
      bold: true,
      width: priceWidth,
      align: 'right',
    });
  }
  if (reservation) {
    text(doc, 'RESERVADO', right - 120, top + (rate ? 38 : 28), {
      size: 9,
      bold: true,
      color: COLOR.void,
      width: 120,
      align: 'right',
    });
  }

  // Datos en dos columnas
  const category = animal.geneticCategory
    ? GENETIC_CATEGORY_LABEL[animal.geneticCategory] +
      (animal.geneticCategoryConfirmed ? '' : ' (esperada)')
    : null;
  const { weaning, sixMonths, yearling } = item.adjustedWeights;
  const adjusted = [
    weaning && `${formatNumber(weaning.weightKg)} (90 d)`,
    sixMonths && `${formatNumber(sixMonths.weightKg)} (180 d)`,
    yearling && `${formatNumber(yearling.weightKg)} (365 d)`,
  ]
    .filter(Boolean)
    .join(' · ');
  const last = item.lastWeight;
  const fields: [string, string | null][] = [
    [
      'Nacimiento',
      animal.birthDate
        ? `${formatDate(animal.birthDate)}${item.age ? ` (${formatMonths(item.age.ageMonths)})` : ''}`
        : null,
    ],
    [
      'Categoría de pista',
      item.age?.showCategory
        ? SHOW_CATEGORY_LABEL[item.age.showCategory]
        : null,
    ],
    ['Categoría genética', category],
    ['Registro ABSID', animal.absidRegistry],
    [
      'Último peso',
      last
        ? `${formatNumber(last.weightKg)} kg${last.isEstimated ? ' (estimado)' : ''}, ${formatDate(last.weighedAt)}`
        : null,
    ],
    ['Peso ajustado, kg', adjusted || null],
    [
      'Padre',
      sire ? [sire.earTag, sire.name].filter(Boolean).join(' · ') : null,
    ],
    ['Madre', dam ? [dam.earTag, dam.name].filter(Boolean).join(' · ') : null],
  ];
  fields.forEach(([label, value], i) => {
    const y = top + 47 + i * 12.2;
    text(doc, `${label}:`, x, y, { size: 9.5, bold: true, width: 96 });
    text(doc, value || EMPTY, x + 96, y, {
      size: 9.5,
      width: right - x - 96,
      height: 11,
    });
  });
  if (notes) {
    text(doc, notes, x, top + 147, {
      size: 9,
      color: COLOR.muted,
      width: right - x,
      height: 11,
    });
  }
}

// ---------- Texto ----------

interface TextOptions {
  size: number;
  bold?: boolean;
  color?: string;
  width?: number;
  /** Alto máximo: lo que no entra se corta con puntos suspensivos. */
  height?: number;
  align?: 'left' | 'center' | 'right';
}

function text(
  doc: Doc,
  value: string,
  x: number,
  y: number,
  { size, bold, color = COLOR.text, ...options }: TextOptions,
): void {
  doc
    .font(bold ? FONT.bold : FONT.regular)
    .fontSize(size)
    .fillColor(color)
    .text(value, x, y, {
      ...options,
      ...(options.height ? { ellipsis: true } : {}),
      ...(options.width ? {} : { lineBreak: false }),
    });
}

const receiptNumber = (n: number) => String(n).padStart(5, '0');
const formatDate = (date: string) => date.split('-').reverse().join('/');
const formatNumber = (n: number) =>
  n.toLocaleString('es-BO', { maximumFractionDigits: 2 });

function formatMonths(months: number): string {
  if (months < 24) return months === 1 ? '1 mes' : `${months} meses`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return `${years} años${rest ? ` y ${rest} ${rest === 1 ? 'mes' : 'meses'}` : ''}`;
}
