/**
 * ==============================================================================
 * MP DISTRIBUCIONES - SINCRONIZACIÓN BIDIRECCIONAL GOOGLE SHEETS <-> WEB
 * ==============================================================================
 * Cómo instalar en Google Sheets ("MP (LISTA VENTAS)"):
 *   1. Menú: Extensiones -> Apps Script
 *   2. Borrá el contenido inicial y pegá TODO este archivo.
 *   3. Cambiá SYNC_SECRET abajo por la misma clave que pusiste en Vercel
 *      (variable SHEETS_SYNC_SECRET).
 *   4. Guardá (Ctrl+S / Cmd+S) y recargá el Google Sheets.
 *   5. En el nuevo menú superior "MP Web":
 *      a) "0. Activar sincronización automática" (aceptá permisos de Google).
 *      b) "1. Vincular productos existentes (primera vez)" (empareja sin tocar fotos).
 *   6. Para habilitar Web -> Sheets (descuento de pedidos y ediciones desde el Admin):
 *      En Apps Script -> Implementar -> Nueva implementación -> Aplicación web:
 *        - Ejecutar como: Yo
 *        - Quién tiene acceso: Cualquier persona (la clave SYNC_SECRET bloquea accesos externos)
 *      Copiá la URL terminada en /exec y pegala en Vercel como GOOGLE_SHEETS_WEBAPP_URL.
 * ==============================================================================
 */

const CONFIG = {
  SHEET_NAME: 'LISTA',
  WEB_API_URL: 'https://www.mayoristamp.com.ar/api/sync-from-sheets',
  SYNC_SECRET: 'PEGAR_AQUI_TU_CLAVE_SECRETA',
  ID_HEADER: '_MP_WEB_ID',
  PHOTO_HEADER: '_MP_PHOTO_URL',
};

// ==============================================================================
// MENÚ PERSONALIZADO EN GOOGLE SHEETS
// ==============================================================================
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('MP Web')
    .addItem('0. Activar sincronización automática', 'installAutoSyncTrigger')
    .addSeparator()
    .addItem('1. Vincular productos existentes (primera vez)', 'linkExistingProductsFromWeb')
    .addItem('2. Sincronizar TODO hacia la Web', 'syncAllToWeb')
    .addItem('3. Importar fotos faltantes (Columna F)', 'importMissingPhotosToWeb')
    .addToUi();
}

function installAutoSyncTrigger() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const triggers = ScriptApp.getProjectTriggers();
  let alreadyExists = false;

  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'onSheetEditInstallable') {
      alreadyExists = true;
      break;
    }
  }

  if (!alreadyExists) {
    ScriptApp.newTrigger('onSheetEditInstallable')
      .forSpreadsheet(ss)
      .onEdit()
      .create();
  }

  const sheet = getTargetSheet_();
  ensureTechnicalColumns_(sheet);

  SpreadsheetApp.getUi().alert(
    'Sincronización automática activada',
    'Listo. Cada vez que edites stock, costos, precios, fotos o los dólares MIX/OFI/YAC en la pestaña "' +
      CONFIG.SHEET_NAME +
      '", los cambios se reflejarán automáticamente en la web.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

// ==============================================================================
// UTILIDADES SEGURAS DE COLUMNAS OCULTAS (NUNCA PISA COLUMNAS EXISTENTES)
// ==============================================================================
function getTargetSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    throw new Error('No se encontró la pestaña "' + CONFIG.SHEET_NAME + '".');
  }
  return sheet;
}

function isColumnCompletelyEmpty_(sheet, colIndex) {
  const lastRow = Math.max(sheet.getLastRow(), 1);
  const range = sheet.getRange(1, colIndex, lastRow, 1);
  const values = range.getValues();
  const formulas = range.getFormulas();
  for (let i = 0; i < lastRow; i++) {
    if (values[i][0] !== '' && values[i][0] !== null && values[i][0] !== undefined) {
      return false;
    }
    if (formulas[i][0] !== '') {
      return false;
    }
  }
  return true;
}

function findOrCreateHiddenColumn_(sheet, headerName) {
  const maxCols = Math.max(sheet.getMaxColumns(), sheet.getLastColumn(), 6);
  const row1 = sheet.getRange(1, 1, 1, maxCols).getValues()[0];

  for (let c = 0; c < row1.length; c++) {
    if (String(row1[c] || '').trim() === headerName) {
      return c + 1;
    }
  }

  // Buscar la primera columna completamente vacía DESPUÉS de la última columna usada (incluyendo ocultas)
  let candidateCol = Math.max(sheet.getLastColumn() + 1, 7);
  while (candidateCol <= sheet.getMaxColumns()) {
    if (isColumnCompletelyEmpty_(sheet, candidateCol)) {
      break;
    }
    candidateCol++;
  }

  if (candidateCol > sheet.getMaxColumns()) {
    sheet.insertColumnAfter(sheet.getMaxColumns());
    candidateCol = sheet.getMaxColumns();
  }

  sheet.getRange(1, candidateCol).setValue(headerName);
  sheet.hideColumns(candidateCol);
  return candidateCol;
}

function ensureTechnicalColumns_(sheet) {
  const idCol = findOrCreateHiddenColumn_(sheet, CONFIG.ID_HEADER);
  const photoCol = findOrCreateHiddenColumn_(sheet, CONFIG.PHOTO_HEADER);
  return { idCol: idCol, photoCol: photoCol };
}

// ==============================================================================
// PARSEO DE FILAS, FÓRMULAS Y DÓLARES DE "LISTA"
// ==============================================================================
function normalizeName_(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNumber_(val) {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const str = String(val || '').trim();
  if (!str) return null;
  // Soporta formato argentino "$1.375.793,50" y estándar "1375793.50"
  let clean = str.replace(/[^0-9,.-]/g, '');
  if (!clean) return null;
  const hasComma = clean.indexOf(',') !== -1;
  const hasDot = clean.indexOf('.') !== -1;
  if (hasComma && hasDot) {
    if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else {
      clean = clean.replace(/,/g, '');
    }
  } else if (hasComma) {
    clean = clean.replace(',', '.');
  }
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

function readDollarRates_(sheet) {
  const headers = sheet.getRange('D1:F1').getValues()[0];
  const values = sheet.getRange('D2:F2').getValues()[0];
  return {
    dolar1: parseNumber_(values[0]) || 1660,
    dolar2: parseNumber_(values[1]) || 1650,
    dolar3: parseNumber_(values[2]) || 1685,
    labels: {
      dolar1: String(headers[0] || 'MIX').trim() || 'MIX',
      dolar2: String(headers[1] || 'OFI').trim() || 'OFI',
      dolar3: String(headers[2] || 'YAC').trim() || 'YAC',
    },
  };
}

function detectDollarKeyFromFormula_(formulaE) {
  const f = String(formulaE || '').toUpperCase();
  if (/\$?D\$?2\b/.test(f)) return 'dolar1';
  if (/\$?E\$?2\b/.test(f)) return 'dolar2';
  if (/\$?F\$?2\b/.test(f)) return 'dolar3';
  return null;
}

function detectMarginFromFormula_(formulaC) {
  const f = String(formulaC || '').trim().replace(',', '.');
  const match = f.match(/^=\s*E\d+\s*\*\s*([0-9]+(?:\.[0-9]+)?)$/i);
  if (match) {
    const multiplier = Number(match[1]);
    if (Number.isFinite(multiplier) && multiplier > 0) {
      return Number(((multiplier - 1) * 100).toPrecision(10));
    }
  }
  return null;
}

function isCategoryHeaderRow_(colA, colB) {
  return String(colA || '').trim().toUpperCase() === 'STOCK' && String(colB || '').trim() !== '';
}

function getPhotoLinkFromCell_(cell) {
  try {
    const rich = cell.getRichTextValue();
    if (rich) {
      const direct = rich.getLinkUrl();
      if (direct) return direct.trim();
      const runs = rich.getRuns();
      for (let i = 0; i < runs.length; i++) {
        const u = runs[i].getLinkUrl();
        if (u) return u.trim();
      }
    }
  } catch (e) {}

  try {
    const formula = cell.getFormula();
    if (formula) {
      const m = formula.match(/HYPERLINK\(\s*"([^"]+)"/i);
      if (m && m[1]) return m[1].trim();
    }
  } catch (e) {}

  const raw = String(cell.getValue() || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  return '';
}

function buildRowsPayload_(sheet, startRow, endRow) {
  const cols = ensureTechnicalColumns_(sheet);
  const lastRow = sheet.getLastRow();
  if (lastRow < 4) return [];

  const clampedStart = Math.max(4, startRow);
  const clampedEnd = Math.min(lastRow, endRow);
  if (clampedEnd < clampedStart) return [];

  // Leer categorías desde la fila 3 hasta clampedEnd para conocer el rubro exacto de cada fila
  const colABAll = sheet.getRange(3, 1, clampedEnd - 2, 2).getValues();
  const categoryByRow = {};
  let currentCategory = 'VARIOS';
  for (let i = 0; i < colABAll.length; i++) {
    const rNum = 3 + i;
    if (isCategoryHeaderRow_(colABAll[i][0], colABAll[i][1])) {
      currentCategory = String(colABAll[i][1]).trim();
    }
    categoryByRow[rNum] = currentCategory;
  }

  const numRows = clampedEnd - clampedStart + 1;
  const mainValues = sheet.getRange(clampedStart, 1, numRows, 6).getValues();
  const mainFormulas = sheet.getRange(clampedStart, 1, numRows, 6).getFormulas();
  const idValues = sheet.getRange(clampedStart, cols.idCol, numRows, 1).getValues();

  const rows = [];
  for (let i = 0; i < numRows; i++) {
    const rNum = clampedStart + i;
    const colA = mainValues[i][0];
    const colB = mainValues[i][1];
    if (isCategoryHeaderRow_(colA, colB)) continue;

    const name = String(colB || '').trim();
    if (!name) continue;

    const stockQty = parseNumber_(colA);
    const priceARS = parseNumber_(mainValues[i][2]);
    const costUSD = parseNumber_(mainValues[i][3]);
    const costARS = parseNumber_(mainValues[i][4]);
    const formulaC = mainFormulas[i][2];
    const formulaE = mainFormulas[i][4];

    const dollarRateKey = detectDollarKeyFromFormula_(formulaE);
    const marginFromFormula = detectMarginFromFormula_(formulaC);
    const priceCurrency =
      costUSD != null && costUSD > 0
        ? 'USD'
        : dollarRateKey
        ? 'USD'
        : costARS != null && costARS > 0
        ? 'ARS'
        : 'USD';

    rows.push({
      rowNumber: rNum,
      id: String(idValues[i][0] || '').trim() || undefined,
      name: name,
      category: categoryByRow[rNum] || 'VARIOS',
      stockQuantity: stockQty != null ? Math.max(0, stockQty) : 0,
      costUSD: costUSD,
      costARS: costARS,
      priceARS: priceARS,
      profitMargin: marginFromFormula,
      dollarRateKey: dollarRateKey || undefined,
      priceCurrency: priceCurrency,
    });
  }

  return rows;
}

// ==============================================================================
// COMUNICACIÓN CON VERCEL (SHEETS -> WEB)
// ==============================================================================
function callWebApi_(payload) {
  if (!CONFIG.SYNC_SECRET || CONFIG.SYNC_SECRET === 'PEGAR_AQUI_TU_CLAVE_SECRETA') {
    throw new Error('Configurá primero CONFIG.SYNC_SECRET en Apps Script.');
  }

  const res = UrlFetchApp.fetch(CONFIG.WEB_API_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-sync-secret': CONFIG.SYNC_SECRET,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  const text = res.getContentText();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('Respuesta inesperada de la web (HTTP ' + code + '): ' + text.slice(0, 200));
  }

  if (code < 200 || code >= 300 || data.ok === false) {
    throw new Error(data.error || 'Error HTTP ' + code + ' al sincronizar con la web.');
  }

  return data;
}

function applyAssignedIds_(sheet, assignedIds) {
  if (!assignedIds || !assignedIds.length) return;
  const cols = ensureTechnicalColumns_(sheet);
  for (let i = 0; i < assignedIds.length; i++) {
    const item = assignedIds[i];
    if (item.rowNumber && item.id) {
      sheet.getRange(item.rowNumber, cols.idCol).setValue(item.id);
    }
  }
}

// ==============================================================================
// ACCIONES DEL MENÚ: VINCULAR, SYNC TOTAL E IMPORTAR FOTOS
// ==============================================================================
function linkExistingProductsFromWeb() {
  const ui = SpreadsheetApp.getUi();
  const sheet = getTargetSheet_();
  const cols = ensureTechnicalColumns_(sheet);
  const rows = buildRowsPayload_(sheet, 4, sheet.getLastRow());

  if (rows.length === 0) {
    ui.alert('No se encontraron filas de productos en "' + CONFIG.SHEET_NAME + '".');
    return;
  }

  const result = callWebApi_({
    action: 'link_existing',
    rows: rows.map(function (r) {
      return { rowNumber: r.rowNumber, name: r.name };
    }),
  });

  if (result.matches && result.matches.length > 0) {
    for (let i = 0; i < result.matches.length; i++) {
      const m = result.matches[i];
      sheet.getRange(m.rowNumber, cols.idCol).setValue(m.id);
    }
  }

  ui.alert(
    'Vinculación inicial completada',
    'Productos vinculados con Supabase: ' +
      (result.matchedCount || 0) +
      '\nFilas nuevas (aún no estaban en la web): ' +
      (result.unmatchedCount || 0) +
      '\n\nNo se modificó ninguna foto ni dato en la web. Ahora ya podés usar "2. Sincronizar TODO hacia la Web" o editar normalmente.',
    ui.ButtonSet.OK
  );
}

function syncAllToWeb() {
  const ui = SpreadsheetApp.getUi();
  const sheet = getTargetSheet_();
  const dollarRates = readDollarRates_(sheet);
  const allRows = buildRowsPayload_(sheet, 4, sheet.getLastRow());

  if (allRows.length === 0) {
    ui.alert('No se encontraron productos para sincronizar.');
    return;
  }

  let totalSynced = 0;
  const batchSize = 150;
  for (let i = 0; i < allRows.length; i += batchSize) {
    const batch = allRows.slice(i, i + batchSize);
    const res = callWebApi_({
      action: 'upsert_rows',
      dollarRates: i === 0 ? dollarRates : undefined,
      rows: batch,
    });
    applyAssignedIds_(sheet, res.assignedIds);
    totalSynced += res.syncedCount || 0;
  }

  ui.alert(
    'Sincronización completa',
    'Se sincronizaron ' +
      totalSynced +
      ' artículos y las 3 cotizaciones (' +
      dollarRates.labels.dolar1 +
      ' $' +
      dollarRates.dolar1 +
      ', ' +
      dollarRates.labels.dolar2 +
      ' $' +
      dollarRates.dolar2 +
      ', ' +
      dollarRates.labels.dolar3 +
      ' $' +
      dollarRates.dolar3 +
      ') hacia la web.\n\nLas fotos existentes en la web se mantuvieron intactas.',
    ui.ButtonSet.OK
  );
}

// Descarga blob de imagen desde Google Drive o Google Photos
function fetchImageBlobFromUrl_(url) {
  if (!url) return null;

  // 1. Google Drive: drive.google.com/file/d/<ID>/... o ?id=<ID>
  const driveMatch =
    url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
    url.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i) ||
    url.match(/drive\.google\.com\/uc\?.*id=([a-zA-Z0-9_-]+)/i);

  if (driveMatch && driveMatch[1]) {
    const file = DriveApp.getFileById(driveMatch[1]);
    const blob = file.getBlob();
    if (blob && String(blob.getContentType() || '').indexOf('image/') === 0) {
      return blob;
    }
    return null;
  }

  // 2. Google Photos: photos.app.goo.gl/... o photos.google.com/...
  if (/photos\.app\.goo\.gl|photos\.google\.com/i.test(url)) {
    const pageRes = UrlFetchApp.fetch(url, { followRedirects: true, muteHttpExceptions: true });
    if (pageRes.getResponseCode() >= 200 && pageRes.getResponseCode() < 300) {
      const html = pageRes.getContentText();
      const ogMatch =
        html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
        html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
      if (ogMatch && ogMatch[1]) {
        const imgUrl = ogMatch[1].replace(/&amp;/g, '&').replace(/=w\d+-h\d+[^"']*/, '=w1200');
        const imgRes = UrlFetchApp.fetch(imgUrl, { followRedirects: true, muteHttpExceptions: true });
        if (imgRes.getResponseCode() >= 200 && imgRes.getResponseCode() < 300) {
          const blob = imgRes.getBlob();
          if (String(blob.getContentType() || '').indexOf('image/') === 0) {
            return blob;
          }
        }
      }
    }
    return null;
  }

  // 3. URL directa de imagen externa
  if (/^https?:\/\//i.test(url)) {
    const directRes = UrlFetchApp.fetch(url, { followRedirects: true, muteHttpExceptions: true });
    if (directRes.getResponseCode() >= 200 && directRes.getResponseCode() < 300) {
      const blob = directRes.getBlob();
      if (String(blob.getContentType() || '').indexOf('image/') === 0) {
        return blob;
      }
    }
  }

  return null;
}

function uploadPhotoForRow_(sheet, rowNum, productId, photoUrl, forceOverwrite) {
  if (!productId || !photoUrl) return { ok: false, skipped: true };
  const blob = fetchImageBlobFromUrl_(photoUrl);
  if (!blob) return { ok: false, error: 'No se pudo descargar la imagen' };

  const bytes = blob.getBytes();
  if (bytes.length > 4.5 * 1024 * 1024) {
    return { ok: false, error: 'Imagen mayor a 4.5MB' };
  }

  const res = callWebApi_({
    action: 'upload_photo',
    productId: productId,
    imageBase64: Utilities.base64Encode(bytes),
    mimeType: blob.getContentType() || 'image/jpeg',
    forceOverwrite: Boolean(forceOverwrite),
  });

  if (res.ok) {
    const cols = ensureTechnicalColumns_(sheet);
    sheet.getRange(rowNum, cols.photoCol).setValue(photoUrl);
  }
  return res;
}

function importMissingPhotosToWeb() {
  const ui = SpreadsheetApp.getUi();
  const sheet = getTargetSheet_();
  const cols = ensureTechnicalColumns_(sheet);
  const lastRow = sheet.getLastRow();
  if (lastRow < 4) return;

  const missingRes = callWebApi_({ action: 'get_missing_photo_ids' });
  const missingSet = {};
  (missingRes.ids || []).forEach(function (id) {
    missingSet[id] = true;
  });

  const idValues = sheet.getRange(4, cols.idCol, lastRow - 3, 1).getValues();
  let uploaded = 0;
  let failed = 0;
  const maxPerRun = 40; // Evita timeout de 6 min de Apps Script; podés correrlo de nuevo si quedan más

  for (let i = 0; i < idValues.length; i++) {
    if (uploaded + failed >= maxPerRun) break;
    const productId = String(idValues[i][0] || '').trim();
    if (!productId || !missingSet[productId]) continue;

    const rNum = 4 + i;
    const photoUrl = getPhotoLinkFromCell_(sheet.getRange(rNum, 6));
    if (!photoUrl) continue;

    try {
      const r = uploadPhotoForRow_(sheet, rNum, productId, photoUrl, false);
      if (r.ok && !r.skipped) uploaded++;
      else if (!r.ok) failed++;
    } catch (err) {
      failed++;
    }
  }

  ui.alert(
    'Importación de fotos finalizada',
    'Fotos subidas a la web: ' +
      uploaded +
      '\nEnlaces que no se pudieron descargar: ' +
      failed +
      '\n\n(Se procesan hasta ' +
      maxPerRun +
      ' fotos por ejecución para evitar límites de tiempo. Si faltan más, podés volver a tocar esta opción.)',
    ui.ButtonSet.OK
  );
}

// ==============================================================================
// TRIGGER AUTOMÁTICO AL EDITAR EN GOOGLE SHEETS (SHEETS -> WEB)
// ==============================================================================
function onSheetEditInstallable(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  if (!sheet || sheet.getName() !== CONFIG.SHEET_NAME) return;

  const startRow = e.range.getRow();
  const endRow = e.range.getLastRow();
  const startCol = e.range.getColumn();
  const endCol = e.range.getLastColumn();

  try {
    // 1. Si editaron alguna cotización en D2:F2 (MIX / OFI / YAC)
    if (startRow <= 2 && endRow >= 2 && startCol <= 6 && endCol >= 4) {
      const rates = readDollarRates_(sheet);
      callWebApi_({
        action: 'update_dollar_rates',
        rates: rates,
      });
    }

    // 2. Si editaron filas de productos en columnas A..F (fila >= 4)
    if (endRow >= 4 && startCol <= 6) {
      const rows = buildRowsPayload_(sheet, Math.max(4, startRow), endRow);
      if (rows.length > 0) {
        const res = callWebApi_({
          action: 'upsert_rows',
          rows: rows,
        });
        applyAssignedIds_(sheet, res.assignedIds);

        // Revisar siempre columna F (FOTO) de las filas editadas (aunque hayan tocado A..E):
        // si hay enlace nuevo/cambiado respecto a _MP_PHOTO_URL, subir foto automáticamente
        if (rows.length <= 5) {
          const cols = ensureTechnicalColumns_(sheet);
          const idByRow = {};
          (res.assignedIds || []).forEach(function (a) {
            idByRow[a.rowNumber] = a.id;
          });

          for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            const prodId = r.id || idByRow[r.rowNumber];
            if (!prodId) continue;
            const link = getPhotoLinkFromCell_(sheet.getRange(r.rowNumber, 6));
            const prevLink = String(sheet.getRange(r.rowNumber, cols.photoCol).getValue() || '').trim();
            if (link && link !== prevLink) {
              uploadPhotoForRow_(sheet, r.rowNumber, prodId, link, startCol <= 6 && endCol >= 6);
            }
          }
        }
      }
    }
  } catch (err) {
    console.error('[MP Web onEdit Sync Error]:', err);
  }
}

// ==============================================================================
// WEB APP ENDPOINT: RECIBE ACTUALIZACIONES DESDE LA WEB (WEB -> SHEETS)
// ==============================================================================
function findProductRowIndex_(sheet, idCol, productId, productName) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 4) return -1;

  const ids = sheet.getRange(4, idCol, lastRow - 3, 1).getValues();
  if (productId) {
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === productId) {
        return 4 + i;
      }
    }
  }

  if (productName) {
    const targetNorm = normalizeName_(productName);
    const names = sheet.getRange(4, 2, lastRow - 3, 1).getValues();
    for (let i = 0; i < names.length; i++) {
      if (normalizeName_(names[i][0]) === targetNorm) {
        return 4 + i;
      }
    }
  }

  return -1;
}

function findInsertionRowForCategory_(sheet, categoryName) {
  const lastRow = sheet.getLastRow();
  const targetCat = normalizeName_(categoryName || 'VARIOS');
  const colAB = sheet.getRange(3, 1, Math.max(1, lastRow - 2), 2).getValues();

  let insideCategory = false;
  let lastRowInCategory = -1;

  for (let i = 0; i < colAB.length; i++) {
    const rNum = 3 + i;
    const isHeader = isCategoryHeaderRow_(colAB[i][0], colAB[i][1]);
    if (isHeader) {
      if (insideCategory) {
        // Terminó la sección del rubro: insertar justo después de su última fila
        return { insertAfterRow: lastRowInCategory, needsCategoryHeader: false };
      }
      if (normalizeName_(colAB[i][1]) === targetCat) {
        insideCategory = true;
        lastRowInCategory = rNum;
      }
    } else if (insideCategory && String(colAB[i][1] || '').trim() !== '') {
      lastRowInCategory = rNum;
    }
  }

  if (insideCategory) {
    return { insertAfterRow: lastRowInCategory, needsCategoryHeader: false };
  }

  return { insertAfterRow: lastRow, needsCategoryHeader: true };
}

function writeProductToRow_(sheet, rowNum, idCol, p) {
  const stock = Math.max(0, Number(p.stockQuantity) || 0);
  const name = String(p.name || '').trim();
  const priceCurrency = p.priceCurrency === 'ARS' ? 'ARS' : 'USD';
  const dollarKey = p.dollarRateKey === 'dolar2' || p.dollarRateKey === 'dolar3' ? p.dollarRateKey : 'dolar1';
  const dollarCellRef = dollarKey === 'dolar2' ? '$E$2' : dollarKey === 'dolar3' ? '$F$2' : '$D$2';

  sheet.getRange(rowNum, 1).setValue(stock);
  if (name) {
    sheet.getRange(rowNum, 2).setValue(name);
  }

  const margin = p.profitMargin != null && Number.isFinite(Number(p.profitMargin))
    ? Number(p.profitMargin)
    : 15;
  const factor = Number((1 + margin / 100).toPrecision(12));

  if (priceCurrency === 'ARS') {
    const costARS = p.costARS != null && Number(p.costARS) > 0
      ? Number(p.costARS)
      : p.priceARS != null && Number(p.priceARS) > 0
      ? Number((Number(p.priceARS) / factor).toPrecision(12))
      : 0;
    sheet.getRange(rowNum, 4).clearContent();
    sheet.getRange(rowNum, 5).setValue(costARS);
    sheet.getRange(rowNum, 3).setFormula('=E' + rowNum + '*' + factor);
  } else {
    const costUSD = p.costUSD != null && Number(p.costUSD) > 0 ? Number(p.costUSD) : 0;
    sheet.getRange(rowNum, 4).setValue(costUSD);
    sheet.getRange(rowNum, 5).setFormula('=D' + rowNum + '*' + dollarCellRef);
    sheet.getRange(rowNum, 3).setFormula('=E' + rowNum + '*' + factor);
  }

  if (p.id) {
    sheet.getRange(rowNum, idCol).setValue(p.id);
  }
}

function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (lockErr) {
    return jsonOutput_({ ok: false, error: 'Planilla ocupada temporalmente.' });
  }

  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (!body.secret || body.secret !== CONFIG.SYNC_SECRET) {
      return jsonOutput_({ ok: false, error: 'Clave secreta inválida.' });
    }

    const sheet = getTargetSheet_();
    const cols = ensureTechnicalColumns_(sheet);
    const action = body.action;

    // 1. Actualizar los 3 dólares (D2 = MIX, E2 = OFI, F2 = YAC)
    if (action === 'update_dollar_rates' && body.rates) {
      if (Number(body.rates.dolar1) > 0) sheet.getRange('D2').setValue(Number(body.rates.dolar1));
      if (Number(body.rates.dolar2) > 0) sheet.getRange('E2').setValue(Number(body.rates.dolar2));
      if (Number(body.rates.dolar3) > 0) sheet.getRange('F2').setValue(Number(body.rates.dolar3));
      SpreadsheetApp.flush();
      return jsonOutput_({ ok: true, action: action });
    }

    // 2. Descontar stock al confirmar un pedido en la web
    if (action === 'deduct_order_stock' && Array.isArray(body.items)) {
      let updatedCount = 0;
      for (let i = 0; i < body.items.length; i++) {
        const it = body.items[i];
        const rowNum = findProductRowIndex_(sheet, cols.idCol, it.id, it.name);
        if (rowNum === -1) continue;

        const currentVal = parseNumber_(sheet.getRange(rowNum, 1).getValue()) || 0;
        const qtySold = Math.max(0, Number(it.quantitySold) || 0);
        const nextStock = Math.max(0, currentVal - qtySold);
        sheet.getRange(rowNum, 1).setValue(nextStock);
        if (it.id) {
          sheet.getRange(rowNum, cols.idCol).setValue(it.id);
        }
        updatedCount++;
      }
      SpreadsheetApp.flush();
      return jsonOutput_({ ok: true, updatedCount: updatedCount });
    }

    // 3. Actualizar stock directo de uno o varios productos
    if (action === 'update_stock' && Array.isArray(body.items)) {
      let updatedCount = 0;
      for (let i = 0; i < body.items.length; i++) {
        const it = body.items[i];
        const rowNum = findProductRowIndex_(sheet, cols.idCol, it.id, it.name);
        if (rowNum === -1) continue;

        const nextStock = Math.max(0, Number(it.newStock) || 0);
        sheet.getRange(rowNum, 1).setValue(nextStock);
        if (it.id) {
          sheet.getRange(rowNum, cols.idCol).setValue(it.id);
        }
        updatedCount++;
      }
      SpreadsheetApp.flush();
      return jsonOutput_({ ok: true, updatedCount: updatedCount });
    }

    // 4. Editar o crear un producto desde el Panel Admin
    if (action === 'upsert_product' && body.product) {
      const p = body.product;
      let rowNum = findProductRowIndex_(sheet, cols.idCol, p.id, p.name);

      if (rowNum === -1) {
        const pos = findInsertionRowForCategory_(sheet, p.category);
        if (pos.needsCategoryHeader) {
          const headerRow = pos.insertAfterRow + 1;
          sheet.getRange(headerRow, 1, 1, 5).setValues([
            ['STOCK', String(p.category || 'VARIOS').toUpperCase(), 'Lista $', 'COSTO USD', 'COSTO $'],
          ]);
          sheet.getRange(headerRow, 1, 1, 6).setBackground('#b7b7b7').setFontWeight('bold');
          rowNum = headerRow + 1;
        } else {
          sheet.insertRowAfter(pos.insertAfterRow);
          rowNum = pos.insertAfterRow + 1;
          // Copiar formato visual de la fila anterior solo si es producto (no barra gris de rubro)
          if (
            pos.insertAfterRow >= 4 &&
            !isCategoryHeaderRow_(
              sheet.getRange(pos.insertAfterRow, 1).getValue(),
              sheet.getRange(pos.insertAfterRow, 2).getValue()
            )
          ) {
            sheet.getRange(pos.insertAfterRow, 1, 1, 6).copyFormatToRange(sheet, 1, 6, rowNum, rowNum);
          }
        }
      }

      writeProductToRow_(sheet, rowNum, cols.idCol, p);
      SpreadsheetApp.flush();
      return jsonOutput_({ ok: true, rowNumber: rowNum });
    }

    return jsonOutput_({ ok: false, error: 'Acción no reconocida: ' + action });
  } catch (err) {
    return jsonOutput_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}
