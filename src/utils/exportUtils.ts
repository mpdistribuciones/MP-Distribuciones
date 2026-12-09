import * as XLSX from 'xlsx';
import { Order, Product } from '../types';
import { getProductPriceARS, cleanFloat } from '../lib/supabase';

/**
 * Neutralizes formula injection vulnerabilities (CSV/Excel injection)
 * Prepending a single quote (') if the string begins with =, +, -, or @
 */
const sanitizeForExport = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  const str = String(val);
  const trimmed = str.trim();
  if (
    trimmed.startsWith('=') ||
    trimmed.startsWith('+') ||
    trimmed.startsWith('-') ||
    trimmed.startsWith('@')
  ) {
    return `'${str}`;
  }
  return str;
};

/**
 * Export wholesale price list in either XLSX or CSV format (100% en Pesos $ ARS para el cliente)
 */
export const exportPriceList = (
  products: Product[],
  exchangeRate: number,
  format: 'xlsx' | 'csv'
) => {
  const rows = products.map((p) => {
    const priceARS = getProductPriceARS(p, exchangeRate);

    return {
      'Producto': sanitizeForExport(p.name),
      'Rubro': sanitizeForExport(p.category),
      'Subcategoría': sanitizeForExport(p.subcategory || ''),
      'Precio Mayorista ($ ARS)': priceARS,
      'Stock Mayorista': p.stockQuantity,
      'Estado': p.inStock ? 'En Stock' : 'Agotado',
    };
  });

  const dateStr = new Date().toISOString().split('T')[0];
  const baseName = `lista_de_precios_mp_distribuciones_${dateStr}`;

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 48 }, // Producto
      { wch: 34 }, // Rubro
      { wch: 22 }, // Subcategoría
      { wch: 24 }, // Precio ARS
      { wch: 18 }, // Stock
      { wch: 14 }, // Estado
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Lista de Precios');
    XLSX.writeFile(wb, `${baseName}.xlsx`);
  } else {
    const ws = XLSX.utils.json_to_sheet(rows);
    const csvOutput = XLSX.utils.sheet_to_csv(ws, { FS: ';' });
    const blob = new Blob(['\uFEFF' + csvOutput], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${baseName}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
};

/**
 * Export inventory / stock catalog in either XLSX or CSV format (Solo Admin)
 */
export const exportStockCatalog = (
  products: Product[],
  exchangeRate: number,
  format: 'xlsx' | 'csv'
) => {
  const rows = products.map((p) => {
    const priceARS = getProductPriceARS(p, exchangeRate);
    const margin = p.profitMargin != null ? p.profitMargin : 15;
    const costUSD =
      p.costUSD != null
        ? p.costUSD
        : p.priceUSD > 0
        ? cleanFloat(p.priceUSD / (1 + margin / 100))
        : 0;
    const costARS =
      p.costARS != null
        ? p.costARS
        : p.priceARS
        ? cleanFloat(p.priceARS / (1 + margin / 100))
        : cleanFloat(costUSD * exchangeRate);

    return {
      id: sanitizeForExport(p.id),
      name: sanitizeForExport(p.name),
      category: sanitizeForExport(p.category),
      subcategory: sanitizeForExport(p.subcategory || ''),
      costCurrency: sanitizeForExport(p.priceCurrency || 'USD'),
      dollarRateKey: sanitizeForExport(p.dollarRateKey || 'dolar1'),
      costUSD,
      costARS,
      profitMargin: margin,
      priceARS,
      stockQuantity: p.stockQuantity,
      inStock: p.inStock ? 'true' : 'false',
      imageUrl: sanitizeForExport(p.imageUrl),
      description: sanitizeForExport(p.description || ''),
    };
  });

  const dateStr = new Date().toISOString().split('T')[0];
  const baseName = `catalogo_stock_mp_distribuciones_${dateStr}`;

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 18 }, // id
      { wch: 48 }, // name
      { wch: 34 }, // category
      { wch: 22 }, // subcategory
      { wch: 14 }, // costCurrency
      { wch: 14 }, // dollarRateKey
      { wch: 12 }, // costUSD
      { wch: 14 }, // costARS
      { wch: 14 }, // profitMargin
      { wch: 16 }, // priceARS
      { wch: 14 }, // stockQuantity
      { wch: 10 }, // inStock
      { wch: 35 }, // imageUrl
      { wch: 50 }, // description
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventario');
    XLSX.writeFile(wb, `${baseName}.xlsx`);
  } else {
    const ws = XLSX.utils.json_to_sheet(rows);
    const csvOutput = XLSX.utils.sheet_to_csv(ws, { FS: ',' });
    const blob = new Blob(['\uFEFF' + csvOutput], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${baseName}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
};

/**
 * Format ARS currency in Excel without rounding any significant decimals
 */
const getArsNumFmt = (val: number): string => {
  if (Number.isInteger(val)) return '"$" #,##0';
  const decimals = (val.toString().split('.')[1] || '').length;
  const clamped = Math.min(Math.max(decimals, 2), 4);
  return `"$" #,##0.${'0'.repeat(clamped)}`;
};

/**
 * Export a single wholesale order to a modern, minimalist styled Excel (.xlsx)
 */
export const exportOrderToExcel = async (order: Order, exchangeRate: number): Promise<void> => {
  const ExcelJSModule = await import('exceljs');
  const ExcelJS = (ExcelJSModule.default ?? ExcelJSModule) as typeof import('exceljs');

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MP Distribuciones';
  workbook.created = new Date();

  const safeSheetName =
    `Pedido ${String(order.orderNumber || '').replace(/[:\\/?*[\]]/g, '')}`.trim().slice(0, 31) ||
    'Pedido';

  const sheet = workbook.addWorksheet(safeSheetName, {
    views: [{ showGridLines: false }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: {
        left: 0.4,
        right: 0.4,
        top: 0.45,
        bottom: 0.45,
        header: 0.2,
        footer: 0.2,
      },
    },
  });

  // Palette (Modern Minimalist Slate + Subtle Brand Accent)
  const COLOR_INK = 'FF0F172A';        // Slate 900
  const COLOR_TEXT = 'FF334155';       // Slate 700
  const COLOR_MUTED = 'FF64748B';      // Slate 500
  const COLOR_SUBTLE = 'FF94A3B8';     // Slate 400
  const COLOR_SURFACE = 'FFF8FAFC';    // Slate 50
  const COLOR_TOTAL_BG = 'FFF1F5F9';   // Slate 100
  const COLOR_BORDER = 'FFE2E8F0';     // Slate 200
  const COLOR_ACCENT = 'FF2563EB';     // Brand Blue 600
  const COLOR_WHITE = 'FFFFFFFF';

  const FONT_FAMILY = 'Calibri';

  // Column widths: Col A is a clean left margin spacer; B..F hold the document
  sheet.columns = [
    { key: 'spacer', width: 3 },
    { key: 'qty', width: 13 },
    { key: 'product', width: 46 },
    { key: 'category', width: 22 },
    { key: 'unitPrice', width: 19 },
    { key: 'subtotal', width: 21 },
  ];

  const orderDate = new Date(order.date);
  const formattedDate = `${orderDate.toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })} · ${orderDate.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  })} hs`;

  const isConfirmed = order.status === 'confirmado' || order.status === 'completado';
  const isCancelled = order.status === 'cancelado';

  const statusConfig = isConfirmed
    ? { label: 'CONFIRMADO', fg: 'FF047857', bg: 'FFECFDF5' }
    : isCancelled
    ? { label: 'CANCELADO', fg: 'FF475569', bg: 'FFF1F5F9' }
    : { label: 'PENDIENTE', fg: 'FFB45309', bg: 'FFFFFBEB' };

  const deliveryLabel =
    order.deliveryMethod === 'pickup'
      ? 'Retiro en Local (San Nicolás 2277)'
      : order.deliveryMethod === 'rosario_delivery'
      ? 'Cadetería Rosario'
      : 'Envío / Expreso al Interior';

  const customerName = sanitizeForExport(order.buyerName || order.userBusinessName || 'Comercio B2B');
  const totalUnitsPre = order.items.reduce((acc, it) => acc + it.quantity, 0);

  // Row 1: Top breathing margin
  sheet.getRow(1).height = 10;

  // Rows 2-3: Minimalist Typographic Header
  sheet.mergeCells('B2:D2');
  const brandCell = sheet.getCell('B2');
  brandCell.value = 'MP DISTRIBUCIONES';
  brandCell.font = { name: FONT_FAMILY, size: 18, bold: true, color: { argb: COLOR_INK } };
  brandCell.alignment = { vertical: 'bottom', horizontal: 'left' };

  sheet.mergeCells('E2:F2');
  const orderNumCell = sheet.getCell('E2');
  orderNumCell.value = sanitizeForExport(`PEDIDO #${order.orderNumber}`);
  orderNumCell.font = { name: FONT_FAMILY, size: 15, bold: true, color: { argb: COLOR_INK } };
  orderNumCell.alignment = { vertical: 'bottom', horizontal: 'right' };
  sheet.getRow(2).height = 28;

  sheet.mergeCells('B3:D3');
  const subtitleCell = sheet.getCell('B3');
  subtitleCell.value = 'Mayorista de Tecnología  ·  San Nicolás 2277, Rosario';
  subtitleCell.font = { name: FONT_FAMILY, size: 9.5, color: { argb: COLOR_MUTED } };
  subtitleCell.alignment = { vertical: 'middle', horizontal: 'left' };

  sheet.getCell('E3').value = 'ESTADO';
  sheet.getCell('E3').font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: COLOR_SUBTLE } };
  sheet.getCell('E3').alignment = { vertical: 'middle', horizontal: 'right' };

  const statusCell = sheet.getCell('F3');
  statusCell.value = `●  ${statusConfig.label}`;
  statusCell.font = { name: FONT_FAMILY, size: 9.5, bold: true, color: { argb: statusConfig.fg } };
  statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: statusConfig.bg } };
  statusCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(3).height = 22;

  // Row 4: Crisp thin accent rule under header
  sheet.getRow(4).height = 10;
  for (let col = 2; col <= 6; col++) {
    sheet.getCell(4, col).border = {
      top: { style: 'medium', color: { argb: COLOR_ACCENT } },
    };
  }

  // Row 5: Metadata Section Titles
  sheet.mergeCells('B5:C5');
  const clientSecCell = sheet.getCell('B5');
  clientSecCell.value = 'DATOS DEL CLIENTE';
  clientSecCell.font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: COLOR_MUTED } };
  clientSecCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  sheet.mergeCells('D5:F5');
  const deliverySecCell = sheet.getCell('D5');
  deliverySecCell.value = 'INFORMACIÓN DEL PEDIDO';
  deliverySecCell.font = { name: FONT_FAMILY, size: 8.5, bold: true, color: { argb: COLOR_MUTED } };
  deliverySecCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  sheet.getRow(5).height = 22;

  for (let col = 2; col <= 6; col++) {
    const cell = sheet.getCell(5, col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_SURFACE } };
    cell.border = {
      top: { style: 'thin', color: { argb: COLOR_BORDER } },
      bottom: { style: 'thin', color: { argb: COLOR_BORDER } },
      left: col === 2 || col === 4 ? { style: 'thin', color: { argb: COLOR_BORDER } } : undefined,
      right: col === 6 ? { style: 'thin', color: { argb: COLOR_BORDER } } : undefined,
    };
  }

  // Rows 6-9: 2-Column Minimalist Metadata Card
  const metaRows: Array<{
    leftLabel: string;
    leftValue: string;
    rightLabel: string;
    rightValue: string;
    boldLeft?: boolean;
  }> = [
    {
      leftLabel: 'Cliente',
      leftValue: customerName,
      rightLabel: 'Fecha y hora',
      rightValue: formattedDate,
      boldLeft: true,
    },
    {
      leftLabel: 'CUIT / DNI',
      leftValue: sanitizeForExport(order.cuit || '—'),
      rightLabel: 'Entrega',
      rightValue: deliveryLabel,
    },
    {
      leftLabel: 'Teléfono',
      leftValue: sanitizeForExport(order.phone || '—'),
      rightLabel: 'Dirección',
      rightValue: sanitizeForExport(order.shippingAddress || 'Retiro en local'),
    },
    {
      leftLabel: 'Facturación',
      leftValue: sanitizeForExport(order.invoiceType || '—'),
      rightLabel: 'Resumen',
      rightValue: `${order.items.length} ${order.items.length === 1 ? 'artículo' : 'artículos'}  ·  ${totalUnitsPre} ${totalUnitsPre === 1 ? 'unidad' : 'unidades'}`,
    },
  ];

  let currentRow = 6;
  metaRows.forEach((meta, idx) => {
    const r = currentRow;
    const isLastMeta = idx === metaRows.length - 1 && !order.notes;

    sheet.mergeCells(`E${r}:F${r}`);

    const lLabel = sheet.getCell(`B${r}`);
    lLabel.value = meta.leftLabel;
    lLabel.font = { name: FONT_FAMILY, size: 9.5, color: { argb: COLOR_MUTED } };
    lLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const lVal = sheet.getCell(`C${r}`);
    lVal.value = meta.leftValue;
    lVal.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: Boolean(meta.boldLeft),
      color: { argb: COLOR_INK },
    };
    lVal.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

    const rLabel = sheet.getCell(`D${r}`);
    rLabel.value = meta.rightLabel;
    rLabel.font = { name: FONT_FAMILY, size: 9.5, color: { argb: COLOR_MUTED } };
    rLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const rVal = sheet.getCell(`E${r}`);
    rVal.value = meta.rightValue;
    rVal.font = { name: FONT_FAMILY, size: 10, color: { argb: COLOR_INK } };
    rVal.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

    const maxChars = Math.max(meta.leftValue.length, meta.rightValue.length);
    sheet.getRow(r).height = maxChars > 44 ? 30 : 21;

    for (let col = 2; col <= 6; col++) {
      const cell = sheet.getCell(r, col);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_WHITE } };
      cell.border = {
        left: col === 2 || col === 4 ? { style: 'thin', color: { argb: COLOR_BORDER } } : undefined,
        right: col === 6 ? { style: 'thin', color: { argb: COLOR_BORDER } } : undefined,
        bottom: isLastMeta
          ? { style: 'thin', color: { argb: COLOR_BORDER } }
          : { style: 'hair', color: { argb: COLOR_BORDER } },
      };
    }

    currentRow++;
  });

  // Optional Observaciones row inside the card
  if (order.notes && order.notes.trim()) {
    const r = currentRow;
    const cleanNotes = sanitizeForExport(order.notes.trim());
    sheet.mergeCells(`C${r}:F${r}`);

    const nLabel = sheet.getCell(`B${r}`);
    nLabel.value = 'Notas';
    nLabel.font = { name: FONT_FAMILY, size: 9.5, bold: true, color: { argb: COLOR_MUTED } };
    nLabel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const nVal = sheet.getCell(`C${r}`);
    nVal.value = cleanNotes;
    nVal.font = { name: FONT_FAMILY, size: 9.5, italic: true, color: { argb: COLOR_TEXT } };
    nVal.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

    sheet.getRow(r).height = cleanNotes.length > 85 ? 36 : 24;

    for (let col = 2; col <= 6; col++) {
      const cell = sheet.getCell(r, col);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_SURFACE } };
      cell.border = {
        left: col === 2 ? { style: 'thin', color: { argb: COLOR_BORDER } } : undefined,
        right: col === 6 ? { style: 'thin', color: { argb: COLOR_BORDER } } : undefined,
        bottom: { style: 'thin', color: { argb: COLOR_BORDER } },
      };
    }

    currentRow++;
  }

  // Breathing spacer before items table
  sheet.getRow(currentRow).height = 14;
  currentRow++;

  // Table Header Row (Sleek dark minimalist bar)
  const tableHeaderRowIdx = currentRow;
  const headers: Array<{ col: number; label: string; align: 'center' | 'left' | 'right' }> = [
    { col: 2, label: 'CANT.', align: 'center' },
    { col: 3, label: 'PRODUCTO', align: 'left' },
    { col: 4, label: 'RUBRO', align: 'left' },
    { col: 5, label: 'PRECIO UNIT.', align: 'right' },
    { col: 6, label: 'SUBTOTAL', align: 'right' },
  ];

  headers.forEach(({ col, label, align }) => {
    const cell = sheet.getCell(tableHeaderRowIdx, col);
    cell.value = label;
    cell.font = { name: FONT_FAMILY, size: 9.5, bold: true, color: { argb: COLOR_WHITE } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_INK } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: align,
      indent: align === 'left' ? 1 : 0,
    };
  });
  sheet.getRow(tableHeaderRowIdx).height = 26;
  currentRow++;

  // Product Rows
  const firstItemRow = currentRow;
  let totalUnits = 0;
  let computedTotalARS = 0;

  order.items.forEach((item, index) => {
    const r = currentRow;
    const unitARS = cleanFloat(
      item.product.priceARS && item.product.priceARS > 0
        ? item.product.priceARS
        : item.product.priceUSD * exchangeRate
    );
    const subtotalARS = cleanFloat(unitARS * item.quantity);
    totalUnits += item.quantity;
    computedTotalARS = cleanFloat(computedTotalARS + subtotalARS);

    const rowBg = index % 2 === 1 ? COLOR_SURFACE : COLOR_WHITE;
    const productName = sanitizeForExport(item.product.name);
    const categoryName = sanitizeForExport(item.product.category || '');

    const qtyCell = sheet.getCell(r, 2);
    qtyCell.value = item.quantity;
    qtyCell.numFmt = '#,##0';
    qtyCell.font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: COLOR_INK } };
    qtyCell.alignment = { vertical: 'middle', horizontal: 'center' };

    const nameCell = sheet.getCell(r, 3);
    nameCell.value = productName;
    nameCell.font = { name: FONT_FAMILY, size: 10, color: { argb: COLOR_INK } };
    nameCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };

    const catCell = sheet.getCell(r, 4);
    catCell.value = categoryName;
    catCell.font = { name: FONT_FAMILY, size: 9, color: { argb: COLOR_MUTED } };
    catCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };

    const unitCell = sheet.getCell(r, 5);
    unitCell.value = unitARS;
    unitCell.numFmt = getArsNumFmt(unitARS);
    unitCell.font = { name: FONT_FAMILY, size: 10, color: { argb: COLOR_TEXT } };
    unitCell.alignment = { vertical: 'middle', horizontal: 'right' };

    const subCell = sheet.getCell(r, 6);
    subCell.value = { formula: `B${r}*E${r}`, result: subtotalARS };
    subCell.numFmt = getArsNumFmt(subtotalARS);
    subCell.font = { name: FONT_FAMILY, size: 10, bold: true, color: { argb: COLOR_INK } };
    subCell.alignment = { vertical: 'middle', horizontal: 'right' };

    // Estimate wrapped row height gracefully so long product names never clip
    const nameLines = Math.ceil(productName.length / 44);
    const catLines = Math.ceil(categoryName.length / 22);
    const lines = Math.max(1, nameLines, catLines);
    sheet.getRow(r).height = lines > 1 ? lines * 15 + 10 : 25;

    for (let col = 2; col <= 6; col++) {
      const cell = sheet.getCell(r, col);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
      cell.border = {
        bottom: { style: 'thin', color: { argb: COLOR_BORDER } },
      };
    }

    currentRow++;
  });

  const lastItemRow = currentRow - 1;
  const finalTotalARS = cleanFloat(
    order.totalARS || computedTotalARS || order.totalUSD * exchangeRate
  );
  const useLiveTotalFormula =
    order.items.length > 0 && Math.abs(finalTotalARS - computedTotalARS) < 0.01;

  // Total Summary Row
  const totalRowIdx = currentRow;
  sheet.getRow(totalRowIdx).height = 32;

  const totalQtyCell = sheet.getCell(totalRowIdx, 2);
  totalQtyCell.value =
    order.items.length > 0
      ? { formula: `SUM(B${firstItemRow}:B${lastItemRow})`, result: totalUnits }
      : 0;
  totalQtyCell.numFmt = '#,##0';
  totalQtyCell.font = { name: FONT_FAMILY, size: 11, bold: true, color: { argb: COLOR_INK } };
  totalQtyCell.alignment = { vertical: 'middle', horizontal: 'center' };

  const totalSummaryText = sheet.getCell(totalRowIdx, 3);
  totalSummaryText.value = `${order.items.length} ${order.items.length === 1 ? 'producto' : 'productos'}  ·  ${totalUnits} ${totalUnits === 1 ? 'unidad' : 'unidades'}`;
  totalSummaryText.font = { name: FONT_FAMILY, size: 9.5, color: { argb: COLOR_MUTED } };
  totalSummaryText.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  const totalLabelCell = sheet.getCell(totalRowIdx, 5);
  totalLabelCell.value = 'TOTAL ($ ARS)';
  totalLabelCell.font = { name: FONT_FAMILY, size: 10.5, bold: true, color: { argb: COLOR_INK } };
  totalLabelCell.alignment = { vertical: 'middle', horizontal: 'right' };

  const totalValueCell = sheet.getCell(totalRowIdx, 6);
  totalValueCell.value = useLiveTotalFormula
    ? { formula: `SUM(F${firstItemRow}:F${lastItemRow})`, result: finalTotalARS }
    : finalTotalARS;
  totalValueCell.numFmt = getArsNumFmt(finalTotalARS);
  totalValueCell.font = { name: FONT_FAMILY, size: 13, bold: true, color: { argb: COLOR_INK } };
  totalValueCell.alignment = { vertical: 'middle', horizontal: 'right' };

  for (let col = 2; col <= 6; col++) {
    const cell = sheet.getCell(totalRowIdx, col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_TOTAL_BG } };
    cell.border = {
      top: { style: 'thin', color: { argb: COLOR_INK } },
      bottom: { style: 'medium', color: { argb: COLOR_INK } },
    };
  }

  // Minimalist Footer
  const footerRowIdx = totalRowIdx + 2;
  sheet.mergeCells(`B${footerRowIdx}:F${footerRowIdx}`);
  const footerCell = sheet.getCell(footerRowIdx, 2);
  footerCell.value =
    'MP Distribuciones  ·  Valores expresados en Pesos Argentinos ($ ARS)  ·  Documento interno de pedido mayorista';
  footerCell.font = { name: FONT_FAMILY, size: 8.5, italic: true, color: { argb: COLOR_SUBTLE } };
  footerCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(footerRowIdx).height = 20;

  // Generate buffer and trigger download
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const safeOrderNum = String(order.orderNumber || order.id).replace(/[^a-zA-Z0-9_-]/g, '');
  const safeCustomer = (order.buyerName || order.userBusinessName || 'Comercio_B2B')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 28);

  const fileName = safeCustomer
    ? `pedido_${safeOrderNum}_${safeCustomer}.xlsx`
    : `pedido_${safeOrderNum}.xlsx`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
