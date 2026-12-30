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
import {
  CURRENCY_SYMBOL,
  Currency,
  convert,
} from '@modules/exchange-rates/domain/currency';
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
  formatAmount,
  formatMoney,
  formatRate,
  fromCents,
  toCents,
} from '../../domain/sale-rules';
import { amountInWords } from '../../domain/amount-in-words';
import type { PaymentGood } from '../persistence/sale.repository';
import { PURCHASE_UNIT_LABEL } from '@modules/inventory/domain/inventory-rules';
import type { PurchaseUnit } from '@modules/inventory/domain/inventory.enums';
import {
  CustomerDocumentType,
  InstallmentStatus,
  PaymentKind,
  SaleChannel,
} from '../../domain/sales.enums';
import type { InstallmentState } from '../../domain/credit-rules';
import type { SaleStatement } from '../../domain/account-statement';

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

/** Una venta en el estado de cuenta: sus movimientos y su plan de cuotas. */
export interface StatementBlock {
  sale: SaleRow;
  statement: SaleStatement;
  installments: InstallmentState[];
}

export interface SaleStatementData {
  farm: CertificateFarm;
  customer: CustomerView;
  /** Fecha del estado de cuenta (hoy). */
  date: string;
  block: StatementBlock;
}

export interface CustomerStatementTotals {
  sales: number;
  total: number;
  paid: number;
  balance: number;
}

export interface CustomerStatementData {
  farm: CertificateFarm;
  customer: CustomerView;
  date: string;
  /** Ventas vigentes (no anuladas), de la más antigua a la más nueva. */
  sales: { sale: SaleRow; settled: number; balance: number }[];
  /** Sumas por moneda; solo las monedas con ventas. */
  totals: Partial<Record<Currency, CustomerStatementTotals>>;
  /** Detalle de las ventas con saldo distinto de 0. */
  details: StatementBlock[];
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

  /** Estado de cuenta de una venta: movimientos con saldo y cuotas. */
  saleStatement(data: SaleStatementData): Promise<Buffer> {
    return build(
      {
        size: 'A4',
        layout: 'portrait',
        title: `Estado de cuenta, venta N.º ${data.block.sale.number}`,
      },
      data.farm,
      (doc) => writeSaleStatement(doc, data),
    );
  }

  /** Estado de cuenta de un cliente: todas sus ventas y lo que debe. */
  customerStatement(data: CustomerStatementData): Promise<Buffer> {
    return build(
      {
        size: 'A4',
        layout: 'portrait',
        title: `Estado de cuenta de ${data.customer.name}`,
      },
      data.farm,
      (doc) => writeCustomerStatement(doc, data),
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

  // CI (o NIT) en su propia línea; si el cliente no lo tiene, queda en blanco.
  const documentLabel = `${DOCUMENT_LABEL[customer.documentType ?? CustomerDocumentType.CI]}:`;
  const animals = lines
    .map(({ animal }) => [animal.earTag, animal.name].filter(Boolean).join(' '))
    .join(', ');
  const rows: [string, string, number][] = [
    [refund ? 'Entregué a:' : 'Recibí de:', customer.name, 14],
    [documentLabel, customer.documentNumber ?? '', 14],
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
      payment.goods
        ? `${PAYMENT_METHOD_LABEL[payment.method]}: ${payment.goods
            .map(
              (g) =>
                `${goodQuantity(g)} de ${g.name} (${formatMoney(g.value, payment.currency)})`,
            )
            .join('; ')}`
        : `${PAYMENT_METHOD_LABEL[payment.method]}${payment.reference ? ` (${payment.reference})` : ''}`,
      payment.goods ? 28 : 14,
    ],
  ];
  let y = 104;
  rows.forEach(([label, value, height], i) => {
    // El nombre y el CI quedan al lado del recuadro del monto.
    const valueWidth = i <= 1 ? inner - 100 - 162 : inner - 100;
    text(doc, label, MARGIN, y, { size: 11, bold: true });
    text(doc, value, MARGIN + 100, y, { size: 11, width: valueWidth, height });
    y += i === 0 ? 18 : i === 1 ? 20 : height + 8;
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

/** Cantidad de un bien en especie como se entregó: «20 qq», «5 ha», «10 bolsas de 40 kg». */
function goodQuantity(good: PaymentGood): string {
  const decimal = (n: number) => String(n).replace('.', ',');
  const unit =
    PURCHASE_UNIT_LABEL[good.purchaseUnit as PurchaseUnit] ?? good.purchaseUnit;
  return `${decimal(good.purchaseQuantity)} ${unit}${good.kgPerUnit ? ` de ${decimal(good.kgPerUnit)} kg` : ''}`;
}
const formatDate = (date: string) => date.split('-').reverse().join('/');
const formatNumber = (n: number) =>
  n.toLocaleString('es-BO', { maximumFractionDigits: 2 });

function formatMonths(months: number): string {
  if (months < 24) return months === 1 ? '1 mes' : `${months} meses`;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return `${years} años${rest ? ` y ${rest} ${rest === 1 ? 'mes' : 'meses'}` : ''}`;
}

// ---------- Estado de cuenta ----------

/** Donde termina el contenido: debajo va el pie de página. */
const STATEMENT_BOTTOM = 790;

const INSTALLMENT_STATUS_LABEL: Record<InstallmentStatus, string> = {
  [InstallmentStatus.PENDING]: 'Pendiente',
  [InstallmentStatus.PARTIAL]: 'Pago parcial',
  [InstallmentStatus.PAID]: 'Pagada',
  [InstallmentStatus.OVERDUE]: 'Vencida',
  [InstallmentStatus.CANCELLED]: 'Anulada',
};

interface Column {
  title: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

/** Escribe hacia abajo y pasa de página cuando no queda lugar. */
class Flow {
  y: number;

  constructor(
    readonly doc: Doc,
    private readonly header: () => number,
  ) {
    this.y = header();
  }

  get width() {
    return this.doc.page.width - MARGIN * 2;
  }

  /** Página nueva si no entran `height` puntos; `repeat` vuelve a dibujar el encabezado de la tabla. */
  ensure(height: number, repeat?: () => void): void {
    if (this.y + height <= STATEMENT_BOTTOM) return;
    this.doc.addPage();
    this.y = this.header();
    repeat?.();
  }

  title(value: string): void {
    this.ensure(40);
    this.y += 6;
    text(this.doc, value, MARGIN, this.y, {
      size: 12,
      bold: true,
      color: COLOR.green,
    });
    this.y += 18;
  }

  note(value: string): void {
    const height = this.measure(value, this.width, 9) + 3;
    this.ensure(height);
    text(this.doc, value, MARGIN, this.y, {
      size: 9,
      color: COLOR.muted,
      width: this.width,
    });
    this.y += height;
  }

  measure(value: string, width: number, size: number, bold = false): number {
    return this.doc
      .font(bold ? FONT.bold : FONT.regular)
      .fontSize(size)
      .heightOfString(value, { width });
  }

  /** Tabla con encabezado repetido en cada página; el alto de la fila se ajusta al texto. */
  table(
    columns: Column[],
    rows: string[][],
    options: { bold?: (row: number) => boolean } = {},
  ): void {
    const pad = 4;
    const head = () => {
      this.doc.rect(MARGIN, this.y, this.width, 16).fill(COLOR.green);
      let x = MARGIN;
      for (const column of columns) {
        text(this.doc, column.title, x + pad, this.y + 4, {
          size: 8.5,
          bold: true,
          color: '#ffffff',
          width: column.width - pad * 2,
          align: column.align ?? 'left',
        });
        x += column.width;
      }
      this.y += 16;
    };
    this.ensure(16 + 16);
    head();
    rows.forEach((row, i) => {
      const bold = options.bold?.(i) ?? false;
      const height =
        Math.max(
          ...row.map((cell, c) =>
            this.measure(cell, columns[c].width - pad * 2, 9, bold),
          ),
        ) + 6;
      this.ensure(height, head);
      if (i % 2 === 1) {
        this.doc.rect(MARGIN, this.y, this.width, height).fill(COLOR.panel);
      }
      let x = MARGIN;
      row.forEach((cell, c) => {
        text(this.doc, cell, x + pad, this.y + 3, {
          size: 9,
          bold,
          width: columns[c].width - pad * 2,
          align: columns[c].align ?? 'left',
        });
        x += columns[c].width;
      });
      this.y += height;
    });
    this.doc
      .lineWidth(0.5)
      .strokeColor(COLOR.border)
      .moveTo(MARGIN, this.y)
      .lineTo(MARGIN + this.width, this.y)
      .stroke();
    this.y += 8;
  }

  /** Recuadro con varios montos uno al lado del otro. */
  figures(items: [string, string][]): void {
    this.ensure(46);
    const width = this.width / items.length;
    this.doc
      .roundedRect(MARGIN, this.y, this.width, 38, 4)
      .fillAndStroke(COLOR.panel, COLOR.border);
    items.forEach(([label, value], i) => {
      const x = MARGIN + width * i;
      text(this.doc, label, x, this.y + 6, {
        size: 8.5,
        color: COLOR.muted,
        width,
        align: 'center',
      });
      text(this.doc, value, x, this.y + 18, {
        size: 11.5,
        bold: true,
        width,
        align: 'center',
      });
    });
    this.y += 46;
  }
}

function statementHeader(
  doc: Doc,
  farm: CertificateFarm,
  customer: CustomerView,
  date: string,
  subtitle: string,
): number {
  const right = doc.page.width - MARGIN;
  doc.image(farmLogo(), MARGIN, 18, { width: 84 });
  text(doc, farm.name.toUpperCase(), 132, 26, {
    size: 14,
    bold: true,
    color: COLOR.green,
    width: right - 132 - 190,
    height: 18,
  });
  text(doc, [farm.locality, farm.region].filter(Boolean).join(', '), 132, 44, {
    size: 9,
    color: COLOR.muted,
  });
  if (farm.phone) {
    text(doc, `Tel. ${farm.phone}`, 132, 56, { size: 9, color: COLOR.muted });
  }
  text(doc, 'ESTADO DE CUENTA', right - 190, 26, {
    size: 15,
    bold: true,
    color: COLOR.green,
    width: 190,
    align: 'right',
  });
  text(doc, subtitle, right - 190, 45, {
    size: 11,
    bold: true,
    width: 190,
    align: 'right',
  });
  text(doc, `Al ${formatDate(date)}`, right - 190, 62, {
    size: 10,
    width: 190,
    align: 'right',
  });
  doc
    .lineWidth(1.5)
    .strokeColor(COLOR.gold)
    .moveTo(MARGIN, 86)
    .lineTo(right, 86)
    .stroke();
  const document =
    customer.documentType && customer.documentNumber
      ? `  ·  ${DOCUMENT_LABEL[customer.documentType]} ${customer.documentNumber}`
      : '';
  const contact = [
    customer.phone && `Tel. ${customer.phone}`,
    customer.locality,
  ]
    .filter(Boolean)
    .join('  ·  ');
  text(doc, 'Cliente:', MARGIN, 94, { size: 10, bold: true });
  text(doc, `${customer.name}${document}`, MARGIN + 48, 94, {
    size: 10,
    width: right - MARGIN - 48,
    height: 12,
  });
  if (contact) {
    text(doc, contact, MARGIN + 48, 107, {
      size: 9,
      color: COLOR.muted,
      width: right - MARGIN - 48,
      height: 11,
    });
  }
  return contact ? 124 : 112;
}

function statementFooter(doc: Doc, farm: CertificateFarm): void {
  const { count } = doc.bufferedPageRange();
  for (let page = 0; page < count; page++) {
    doc.switchToPage(page);
    const footer = [farm.name, farm.phone && `Tel. ${farm.phone}`]
      .filter(Boolean)
      .join('  ·  ');
    text(doc, footer, MARGIN, 808, { size: 9, color: COLOR.muted });
    text(doc, `Página ${page + 1} de ${count}`, MARGIN, 808, {
      size: 9,
      color: COLOR.muted,
      width: doc.page.width - MARGIN * 2,
      align: 'right',
    });
  }
}

const saleLabel = (sale: SaleRow) =>
  `Venta N.º ${sale.number} del ${formatDate(sale.soldOn)}${
    sale.channel === SaleChannel.DIRECT
      ? ''
      : ` (${SALE_CHANNEL_LABEL[sale.channel]}: ${sale.eventName})`
  }`;

const CURRENCY_NAME: Record<Currency, string> = {
  [Currency.BOB]: 'bolivianos',
  [Currency.USD]: 'dólares',
};

/** Importe sin símbolo (la moneda va en el encabezado); vacío si es 0. */
const amount = (value: number) =>
  toCents(value) === 0 ? '' : formatAmount(value);

/** Saldo con su naturaleza: "1.000,00 D" (deudor) o "200,00 A" (acreedor). */
const side = (balance: number) =>
  toCents(balance) === 0
    ? '0,00'
    : `${formatAmount(Math.abs(balance))} ${balance > 0 ? 'D' : 'A'}`;

/** "Saldo deudor" o "Saldo acreedor", para los recuadros. */
const balanceLabel = (balance: number) =>
  balance < 0 ? 'Saldo acreedor (a favor)' : 'Saldo deudor';

const LEGEND =
  'Debe: lo que se carga al cliente. Haber: lo que se le abona. Saldo D: deudor (el cliente debe); A: acreedor (a favor del cliente).';

/** Libro de la cuenta y plan de pagos de una venta. */
function writeStatementBlock(flow: Flow, block: StatementBlock): void {
  const { sale, statement, installments } = block;
  const symbol = CURRENCY_SYMBOL[sale.currency];
  const fixed = 54 + 66 + 74 + 74 + 84;
  flow.table(
    [
      { title: 'Fecha', width: 54 },
      { title: 'Documento', width: 66 },
      { title: 'Concepto', width: flow.width - fixed },
      { title: `Debe (${symbol})`, width: 74, align: 'right' },
      { title: `Haber (${symbol})`, width: 74, align: 'right' },
      { title: `Saldo (${symbol})`, width: 84, align: 'right' },
    ],
    [
      ...statement.entries.map((e) => [
        formatDate(e.date),
        e.document,
        e.description,
        amount(e.debit),
        amount(e.credit),
        side(e.balance),
      ]),
      [
        '',
        '',
        'Sumas',
        formatAmount(statement.totals.debit),
        formatAmount(statement.totals.credit),
        side(statement.totals.balance),
      ],
    ],
    { bold: (row) => row === statement.entries.length },
  );

  const plan = installments.filter(
    (i) => i.status !== InstallmentStatus.CANCELLED,
  );
  if (plan.length === 0) return;
  flow.ensure(60);
  text(flow.doc, 'Plan de pagos', MARGIN, flow.y, {
    size: 10.5,
    bold: true,
    color: COLOR.green,
  });
  flow.y += 15;
  const lateFees = plan.some((i) => i.lateFee > 0);
  const columns: Column[] = [
    { title: 'Cuota', width: 52 },
    { title: 'Vencimiento', width: 70 },
    { title: `Importe (${symbol})`, width: 80, align: 'right' },
    ...(lateFees
      ? [{ title: `Recargo (${symbol})`, width: 74, align: 'right' as const }]
      : []),
    { title: `Amortizado (${symbol})`, width: 86, align: 'right' },
    { title: `Pendiente (${symbol})`, width: 84, align: 'right' },
  ];
  columns.push({
    title: 'Estado',
    width: flow.width - columns.reduce((sum, c) => sum + c.width, 0),
  });
  flow.table(
    columns,
    [
      ...plan.map((i) => [
        i.number === 0 ? 'Inicial' : String(i.number),
        formatDate(i.dueOn),
        formatAmount(i.amount),
        ...(lateFees ? [amount(i.lateFee)] : []),
        formatAmount(i.covered),
        formatAmount(i.pending),
        INSTALLMENT_STATUS_LABEL[i.status],
      ]),
      [
        '',
        'Sumas',
        formatAmount(
          fromCents(plan.reduce((t, i) => t + toCents(i.amount), 0)),
        ),
        ...(lateFees
          ? [
              formatAmount(
                fromCents(plan.reduce((t, i) => t + toCents(i.lateFee), 0)),
              ),
            ]
          : []),
        formatAmount(
          fromCents(plan.reduce((t, i) => t + toCents(i.covered), 0)),
        ),
        formatAmount(
          fromCents(plan.reduce((t, i) => t + toCents(i.pending), 0)),
        ),
        '',
      ],
    ],
    { bold: (row) => row === plan.length },
  );
}

function writeSaleStatement(doc: Doc, data: SaleStatementData): void {
  const { sale, statement } = data.block;
  const flow = new Flow(doc, () =>
    statementHeader(
      doc,
      data.farm,
      data.customer,
      data.date,
      `Venta N.º ${sale.number}`,
    ),
  );
  const facts = [
    saleLabel(sale),
    sale.animals === 1 ? '1 animal' : `${sale.animals} animales`,
    sale.isCredit ? 'a crédito' : 'al contado',
    `en ${CURRENCY_NAME[sale.currency]}`,
    sale.exchangeRate !== null
      ? `tipo de cambio Bs ${formatRate(sale.exchangeRate)}`
      : null,
    sale.seller ? `vendedor: ${sale.seller.name}` : null,
  ]
    .filter(Boolean)
    .join('  ·  ');
  flow.note(facts);
  flow.y += 4;
  const { debit, credit, balance } = statement.totals;
  flow.figures([
    ['Total debe', formatMoney(debit, sale.currency)],
    ['Total haber', formatMoney(credit, sale.currency)],
    [balanceLabel(balance), formatMoney(Math.abs(balance), sale.currency)],
  ]);
  flow.title('Movimientos de la cuenta');
  writeStatementBlock(flow, data.block);
  flow.note(LEGEND);
  statementFooter(doc, data.farm);
}

function writeCustomerStatement(doc: Doc, data: CustomerStatementData): void {
  const count = data.sales.length;
  const flow = new Flow(doc, () =>
    statementHeader(
      doc,
      data.farm,
      data.customer,
      data.date,
      count === 1 ? '1 venta' : `${count} ventas`,
    ),
  );
  if (count === 0) {
    flow.note('El cliente no tiene ventas vigentes.');
    statementFooter(doc, data.farm);
    return;
  }

  // Bolivianos y dólares no se suman: un resumen y una tabla por moneda.
  const currencies = [Currency.BOB, Currency.USD].filter((c) => data.totals[c]);
  for (const currency of currencies) {
    const t = data.totals[currency]!;
    const symbol = CURRENCY_SYMBOL[currency];
    flow.title(`Cuenta en ${CURRENCY_NAME[currency]}`);
    flow.figures([
      ['Ventas', String(t.sales)],
      ['Total debe', formatMoney(t.total, currency)],
      ['Total haber', formatMoney(t.paid, currency)],
      [balanceLabel(t.balance), formatMoney(Math.abs(t.balance), currency)],
    ]);
    const rows = data.sales.filter((s) => s.sale.currency === currency);
    const fixed = 54 + 58 + 78 + 78 + 84 + 56;
    flow.table(
      [
        { title: 'Fecha', width: 54 },
        { title: 'Documento', width: 58 },
        { title: 'Concepto', width: flow.width - fixed },
        { title: `Debe (${symbol})`, width: 78, align: 'right' },
        { title: `Haber (${symbol})`, width: 78, align: 'right' },
        { title: `Saldo (${symbol})`, width: 84, align: 'right' },
        { title: 'Estado', width: 56 },
      ],
      [
        ...rows.map(({ sale, settled, balance }) => [
          formatDate(sale.soldOn),
          `Venta ${sale.number}`,
          `${sale.animals === 1 ? '1 animal' : `${sale.animals} animales`}${
            sale.isCredit ? ', a crédito' : ''
          }${sale.channel === SaleChannel.DIRECT ? '' : ` (${sale.eventName})`}`,
          formatAmount(sale.total),
          formatAmount(settled),
          side(balance),
          toCents(balance) === 0
            ? 'Pagada'
            : balance < 0
              ? 'A favor'
              : sale.overdue
                ? 'Vencida'
                : 'Pendiente',
        ]),
        [
          '',
          '',
          'Sumas',
          formatAmount(t.total),
          formatAmount(t.paid),
          side(t.balance),
          '',
        ],
      ],
      { bold: (row) => row === rows.length },
    );
  }

  for (const block of data.details) {
    const balance = block.statement.totals.balance;
    flow.title(
      `${saleLabel(block.sale)}: ${balanceLabel(balance).toLowerCase()} ${formatMoney(Math.abs(balance), block.sale.currency)}`,
    );
    writeStatementBlock(flow, block);
  }
  flow.note(LEGEND);
  statementFooter(doc, data.farm);
}
