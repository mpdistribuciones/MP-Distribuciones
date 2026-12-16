interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

type DollarRateKey = 'dolar1' | 'dolar2' | 'dolar3';

interface SheetProductRow {
  rowNumber: number;
  id?: string;
  name: string;
  category?: string;
  stockQuantity?: number;
  costUSD?: number | null;
  costARS?: number | null;
  priceARS?: number | null;
  profitMargin?: number | null;
  dollarRateKey?: DollarRateKey;
  priceCurrency?: 'USD' | 'ARS';
}

interface DollarRatesPayload {
  dolar1?: number;
  dolar2?: number;
  dolar3?: number;
  labels?: {
    dolar1?: string;
    dolar2?: string;
    dolar3?: string;
  };
}

interface ExistingProductRow {
  id: string;
  name: string;
  category?: string | null;
  subcategory?: string | null;
  description?: string | null;
  specs?: unknown[] | null;
  price_usd?: number | null;
  price_ars?: number | null;
  price_currency?: string | null;
  in_stock?: boolean | null;
  stock_quantity?: number | null;
  min_wholesale_qty?: number | null;
  image_url?: string | null;
  created_at?: string | null;
}

interface ExistingCostRow {
  product_id: string;
  cost_usd?: number | null;
  cost_ars?: number | null;
  profit_margin?: number | null;
  dollar_rate_key?: string | null;
  cost_currency?: string | null;
}

const DEFAULT_PLACEHOLDER_FRAGMENT = 'mp-logo-placeholder.png';
const DEFAULT_PRODUCT_IMAGE =
  'https://ntalnljwhogbeaorhnlr.supabase.co/storage/v1/object/public/product-images/mp-logo-placeholder.png';

const getEnv = (key: string): string => {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return (proc?.env?.[key] || '').trim();
};

const getHeader = (
  headers: Record<string, string | string[] | undefined>,
  name: string
): string => {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
};

const safeEqual = (a: string, b: string): boolean => {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
};

const cleanFloat = (val: number): number => {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toPrecision(12));
};

const normalizeName = (str: string): string =>
  String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();

const isPlaceholderImage = (url?: string | null): boolean => {
  if (!url || !url.trim()) return true;
  return (
    url.includes(DEFAULT_PLACEHOLDER_FRAGMENT) ||
    url.includes('unsplash.com') ||
    /^https:\/\/(photos\.app\.goo\.gl|photos\.google\.com|drive\.google\.com)\//i.test(url.trim())
  );
};

const decodeBase64ToArrayBuffer = (base64: string): ArrayBuffer => {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return buffer;
};

const buildSupabaseAdminHeaders = (
  serviceKey: string,
  extra: Record<string, string> = {}
): Record<string, string> => {
  const headers: Record<string, string> = {
    apikey: serviceKey,
    ...extra,
  };
  // Legacy service_role keys are JWTs (eyJ...) and need Authorization: Bearer;
  // New sb_secret_ keys are NOT JWTs and authenticate via apikey header alone.
  if (!serviceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
};

const supabaseRest = async <T = unknown>(
  supabaseUrl: string,
  serviceKey: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    prefer?: string;
  } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> => {
  const headers = buildSupabaseAdminHeaders(serviceKey, {
    'Content-Type': 'application/json',
    ...(options.prefer ? { Prefer: options.prefer } : {}),
  });

  const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed && 'message' in parsed
        ? String((parsed as { message?: string }).message)
        : text || `HTTP ${res.status}`;
    return { ok: false, status: res.status, data: null, error: errMsg };
  }

  return { ok: true, status: res.status, data: parsed as T };
};

const fetchCurrentDollarRates = async (
  supabaseUrl: string,
  serviceKey: string
): Promise<{
  dolar1: { key: 'dolar1'; label: string; rate: number };
  dolar2: { key: 'dolar2'; label: string; rate: number };
  dolar3: { key: 'dolar3'; label: string; rate: number };
}> => {
  const fallback = {
    dolar1: { key: 'dolar1' as const, label: 'MIX', rate: 1660 },
    dolar2: { key: 'dolar2' as const, label: 'OFI', rate: 1650 },
    dolar3: { key: 'dolar3' as const, label: 'YAC', rate: 1685 },
  };

  const res = await supabaseRest<Array<{ key: string; value: string }>>(
    supabaseUrl,
    serviceKey,
    'app_settings?select=key,value&key=in.(dollar_rates,exchange_rate)'
  );

  if (!res.ok || !Array.isArray(res.data)) return fallback;

  const ratesRow = res.data.find((r) => r.key === 'dollar_rates');
  const exRow = res.data.find((r) => r.key === 'exchange_rate');

  if (ratesRow?.value) {
    try {
      const parsed = JSON.parse(ratesRow.value);
      return {
        dolar1: {
          key: 'dolar1',
          label: parsed?.dolar1?.label || fallback.dolar1.label,
          rate: Number(parsed?.dolar1?.rate) > 0 ? Number(parsed.dolar1.rate) : fallback.dolar1.rate,
        },
        dolar2: {
          key: 'dolar2',
          label: parsed?.dolar2?.label || fallback.dolar2.label,
          rate: Number(parsed?.dolar2?.rate) > 0 ? Number(parsed.dolar2.rate) : fallback.dolar2.rate,
        },
        dolar3: {
          key: 'dolar3',
          label: parsed?.dolar3?.label || fallback.dolar3.label,
          rate: Number(parsed?.dolar3?.rate) > 0 ? Number(parsed.dolar3.rate) : fallback.dolar3.rate,
        },
      };
    } catch {
      // fall through
    }
  }

  if (exRow?.value && Number(exRow.value) > 0) {
    fallback.dolar1.rate = Number(exRow.value);
  }
  return fallback;
};

const saveDollarRates = async (
  supabaseUrl: string,
  serviceKey: string,
  incoming: DollarRatesPayload
) => {
  const current = await fetchCurrentDollarRates(supabaseUrl, serviceKey);
  const next = {
    dolar1: {
      key: 'dolar1' as const,
      label: incoming.labels?.dolar1?.trim() || current.dolar1.label || 'MIX',
      rate:
        incoming.dolar1 != null && Number(incoming.dolar1) > 0
          ? cleanFloat(Number(incoming.dolar1))
          : current.dolar1.rate,
    },
    dolar2: {
      key: 'dolar2' as const,
      label: incoming.labels?.dolar2?.trim() || current.dolar2.label || 'OFI',
      rate:
        incoming.dolar2 != null && Number(incoming.dolar2) > 0
          ? cleanFloat(Number(incoming.dolar2))
          : current.dolar2.rate,
    },
    dolar3: {
      key: 'dolar3' as const,
      label: incoming.labels?.dolar3?.trim() || current.dolar3.label || 'YAC',
      rate:
        incoming.dolar3 != null && Number(incoming.dolar3) > 0
          ? cleanFloat(Number(incoming.dolar3))
          : current.dolar3.rate,
    },
  };

  const now = new Date().toISOString();
  const res = await supabaseRest(
    supabaseUrl,
    serviceKey,
    'app_settings?on_conflict=key',
    {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: [
        { key: 'dollar_rates', value: JSON.stringify(next), updated_at: now },
        { key: 'exchange_rate', value: String(next.dolar1.rate), updated_at: now },
      ],
    }
  );

  if (!res.ok) {
    throw new Error(`No se pudieron actualizar cotizaciones en app_settings: ${res.error}`);
  }

  return next;
};

const fetchAllProducts = async (
  supabaseUrl: string,
  serviceKey: string
): Promise<ExistingProductRow[]> => {
  const all: ExistingProductRow[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const res = await supabaseRest<ExistingProductRow[]>(
      supabaseUrl,
      serviceKey,
      `products?select=id,name,category,subcategory,description,specs,price_usd,price_ars,price_currency,in_stock,stock_quantity,min_wholesale_qty,image_url,created_at&limit=${pageSize}&offset=${offset}`
    );
    if (!res.ok || !Array.isArray(res.data)) {
      throw new Error(`Error leyendo products: ${res.error}`);
    }
    all.push(...res.data);
    if (res.data.length < pageSize) break;
    offset += pageSize;
  }

  return all;
};

const fetchAllProductCosts = async (
  supabaseUrl: string,
  serviceKey: string
): Promise<ExistingCostRow[]> => {
  const all: ExistingCostRow[] = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const res = await supabaseRest<ExistingCostRow[]>(
      supabaseUrl,
      serviceKey,
      `product_costs?select=product_id,cost_usd,cost_ars,profit_margin,dollar_rate_key,cost_currency&limit=${pageSize}&offset=${offset}`
    );
    if (!res.ok || !Array.isArray(res.data)) {
      throw new Error(`Error leyendo product_costs: ${res.error}`);
    }
    all.push(...res.data);
    if (res.data.length < pageSize) break;
    offset += pageSize;
  }

  return all;
};

const batchUpsert = async (
  supabaseUrl: string,
  serviceKey: string,
  table: string,
  onConflict: string,
  rows: Record<string, unknown>[]
) => {
  for (let i = 0; i < rows.length; i += 100) {
    const batch = rows.slice(i, i + 100);
    const res = await supabaseRest(
      supabaseUrl,
      serviceKey,
      `${table}?on_conflict=${onConflict}`,
      {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: batch,
      }
    );
    if (!res.ok) {
      throw new Error(`Error en upsert de ${table}: ${res.error}`);
    }
  }
};

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const syncSecret = getEnv('SHEETS_SYNC_SECRET');
  if (!syncSecret) {
    return res.status(503).json({
      ok: false,
      error: 'SHEETS_SYNC_SECRET no configurada en Vercel.',
    });
  }

  const supabaseUrl = getEnv('SUPABASE_URL') || getEnv('VITE_SUPABASE_URL');
  const serviceRoleKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(503).json({
      ok: false,
      error: 'SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY no configuradas en Vercel.',
    });
  }

  // Validate shared secret from header or body
  let body: Record<string, unknown> = {};
  if (typeof req.body === 'string') {
    try {
      body = JSON.parse(req.body);
    } catch {
      return res.status(400).json({ ok: false, error: 'JSON inválido.' });
    }
  } else if (req.body && typeof req.body === 'object') {
    body = req.body as Record<string, unknown>;
  }

  const authHeader = getHeader(req.headers, 'authorization');
  const headerSecret =
    getHeader(req.headers, 'x-sync-secret') ||
    (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
    (typeof body.secret === 'string' ? body.secret.trim() : '');

  if (!safeEqual(headerSecret, syncSecret)) {
    return res.status(401).json({ ok: false, error: 'Clave de sincronización inválida.' });
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';

  try {
    // 1. LINK EXISTING PRODUCTS (First-time safe dry match, zero writes to Supabase)
    if (action === 'link_existing') {
      const rows = Array.isArray(body.rows)
        ? (body.rows as Array<{ rowNumber: number; name: string }>)
        : [];
      const existing = await fetchAllProducts(supabaseUrl, serviceRoleKey);

      const byNormName = new Map<string, ExistingProductRow[]>();
      for (const p of existing) {
        const key = normalizeName(p.name);
        if (!byNormName.has(key)) byNormName.set(key, []);
        byNormName.get(key)!.push(p);
      }

      const usedIds = new Set<string>();
      const matches: Array<{ rowNumber: number; id: string; hasCustomImage: boolean }> = [];
      let unmatchedCount = 0;

      for (const r of rows) {
        const key = normalizeName(r.name);
        const candidates = byNormName.get(key) || [];
        const match = candidates.find((c) => !usedIds.has(c.id));
        if (match) {
          usedIds.add(match.id);
          matches.push({
            rowNumber: r.rowNumber,
            id: match.id,
            hasCustomImage: !isPlaceholderImage(match.image_url),
          });
        } else {
          unmatchedCount++;
        }
      }

      return res.status(200).json({
        ok: true,
        matchedCount: matches.length,
        unmatchedCount,
        matches,
      });
    }

    // 2. GET IDS WITH MISSING/PLACEHOLDER PHOTOS
    if (action === 'get_missing_photo_ids') {
      const existing = await fetchAllProducts(supabaseUrl, serviceRoleKey);
      const ids = existing.filter((p) => isPlaceholderImage(p.image_url)).map((p) => p.id);
      return res.status(200).json({ ok: true, ids, count: ids.length });
    }

    // 3. UPDATE 3 DOLLAR RATES & RECALCULATE USD PRODUCTS
    if (action === 'update_dollar_rates') {
      const ratesPayload = (body.rates || {}) as DollarRatesPayload;
      const savedRates = await saveDollarRates(supabaseUrl, serviceRoleKey, ratesPayload);

      const [existingProducts, existingCosts] = await Promise.all([
        fetchAllProducts(supabaseUrl, serviceRoleKey),
        fetchAllProductCosts(supabaseUrl, serviceRoleKey),
      ]);

      const costMap = new Map<string, ExistingCostRow>();
      for (const c of existingCosts) {
        costMap.set(c.product_id, c);
      }

      const now = new Date().toISOString();
      const updatedProducts: Record<string, unknown>[] = [];
      const updatedCosts: Record<string, unknown>[] = [];

      for (const p of existingProducts) {
        const c = costMap.get(p.id);
        const currency = (c?.cost_currency || p.price_currency || 'USD').toUpperCase();
        if (currency === 'ARS') continue;

        const rawKey = c?.dollar_rate_key;
        const rateKey: DollarRateKey =
          rawKey === 'dolar2' || rawKey === 'dolar3' ? rawKey : 'dolar1';
        const rate = savedRates[rateKey].rate;

        const costUSD = c?.cost_usd != null ? Number(c.cost_usd) : 0;
        const margin = c?.profit_margin != null ? Number(c.profit_margin) : null;

        let nextPriceUSD = Number(p.price_usd) || 0;
        let nextCostARS = c?.cost_ars != null ? Number(c.cost_ars) : 0;
        let nextPriceARS = Number(p.price_ars) || 0;

        if (costUSD > 0 && margin != null) {
          const factor = 1 + margin / 100;
          nextPriceUSD = cleanFloat(costUSD * factor);
          nextCostARS = cleanFloat(costUSD * rate);
          nextPriceARS = cleanFloat(nextPriceUSD * rate);
        } else if (nextPriceUSD > 0) {
          nextPriceARS = cleanFloat(nextPriceUSD * rate);
          if (costUSD > 0) {
            nextCostARS = cleanFloat(costUSD * rate);
          }
        } else {
          continue;
        }

        updatedProducts.push({
          id: p.id,
          name: p.name,
          category: p.category || 'VARIOS',
          subcategory: p.subcategory ?? null,
          description: p.description ?? '',
          specs: Array.isArray(p.specs) ? p.specs : [],
          price_usd: nextPriceUSD,
          price_ars: nextPriceARS,
          price_currency: 'USD',
          in_stock: Boolean(p.in_stock),
          stock_quantity: Number(p.stock_quantity) || 0,
          min_wholesale_qty: Number(p.min_wholesale_qty) || 1,
          image_url: p.image_url || DEFAULT_PRODUCT_IMAGE,
          created_at: p.created_at || now,
          updated_at: now,
        });

        if (c) {
          updatedCosts.push({
            product_id: p.id,
            cost_usd: costUSD,
            cost_ars: nextCostARS,
            profit_margin: margin ?? 15,
            dollar_rate_key: rateKey,
            cost_currency: 'USD',
            updated_at: now,
          });
        }
      }

      if (updatedProducts.length > 0) {
        await batchUpsert(supabaseUrl, serviceRoleKey, 'products', 'id', updatedProducts);
      }
      if (updatedCosts.length > 0) {
        await batchUpsert(supabaseUrl, serviceRoleKey, 'product_costs', 'product_id', updatedCosts);
      }

      return res.status(200).json({
        ok: true,
        rates: savedRates,
        recalculatedCount: updatedProducts.length,
      });
    }

    // 4. UPSERT ROWS (Single edited row or full sheet sync)
    if (action === 'upsert_rows') {
      const rows = Array.isArray(body.rows) ? (body.rows as SheetProductRow[]) : [];
      if (rows.length === 0) {
        return res.status(200).json({ ok: true, syncedCount: 0, assignedIds: [] });
      }

      let currentRates = await fetchCurrentDollarRates(supabaseUrl, serviceRoleKey);
      if (body.dollarRates && typeof body.dollarRates === 'object') {
        currentRates = await saveDollarRates(
          supabaseUrl,
          serviceRoleKey,
          body.dollarRates as DollarRatesPayload
        );
      }

      const [existingProducts, existingCosts] = await Promise.all([
        fetchAllProducts(supabaseUrl, serviceRoleKey),
        fetchAllProductCosts(supabaseUrl, serviceRoleKey),
      ]);

      const byId = new Map<string, ExistingProductRow>();
      const byNormName = new Map<string, ExistingProductRow>();
      for (const p of existingProducts) {
        byId.set(p.id, p);
        const norm = normalizeName(p.name);
        if (!byNormName.has(norm)) byNormName.set(norm, p);
      }

      const costById = new Map<string, ExistingCostRow>();
      for (const c of existingCosts) {
        costById.set(c.product_id, c);
      }

      const now = new Date().toISOString();
      const productUpserts: Record<string, unknown>[] = [];
      const costUpserts: Record<string, unknown>[] = [];
      const assignedIds: Array<{ rowNumber: number; id: string }> = [];

      for (const row of rows) {
        const name = String(row.name || '').trim();
        if (!name) continue;

        let targetId = typeof row.id === 'string' ? row.id.trim() : '';
        let existing = targetId ? byId.get(targetId) : undefined;

        // If row has no ID yet, match by exact normalized name to avoid duplicates
        if (!existing && !targetId) {
          const matchedByName = byNormName.get(normalizeName(name));
          if (matchedByName) {
            existing = matchedByName;
            targetId = matchedByName.id;
            assignedIds.push({ rowNumber: row.rowNumber, id: targetId });
          }
        }

        if (!targetId) {
          targetId = `prod_sh_${Date.now()}_${row.rowNumber}_${Math.random()
            .toString(36)
            .slice(2, 5)}`;
          assignedIds.push({ rowNumber: row.rowNumber, id: targetId });
        }

        const existingCost = costById.get(targetId);

        const rawDollarKey = row.dollarRateKey || existingCost?.dollar_rate_key;
        const rateKey: DollarRateKey =
          rawDollarKey === 'dolar2' || rawDollarKey === 'dolar3' ? rawDollarKey : 'dolar1';
        const rate = currentRates[rateKey].rate;

        const incomingCostUSD =
          row.costUSD != null && Number.isFinite(Number(row.costUSD)) ? Number(row.costUSD) : null;
        const incomingCostARS =
          row.costARS != null && Number.isFinite(Number(row.costARS)) ? Number(row.costARS) : null;
        const incomingPriceARS =
          row.priceARS != null && Number.isFinite(Number(row.priceARS))
            ? Number(row.priceARS)
            : null;
        const incomingMargin =
          row.profitMargin != null && Number.isFinite(Number(row.profitMargin))
            ? Number(row.profitMargin)
            : null;

        const priceCurrency: 'USD' | 'ARS' =
          row.priceCurrency === 'ARS'
            ? 'ARS'
            : row.priceCurrency === 'USD'
            ? 'USD'
            : incomingCostUSD != null && incomingCostUSD > 0
            ? 'USD'
            : incomingCostARS != null && incomingCostARS > 0
            ? 'ARS'
            : existing?.price_currency === 'ARS'
            ? 'ARS'
            : 'USD';

        const costUSD =
          priceCurrency === 'USD'
            ? cleanFloat(incomingCostUSD ?? Number(existingCost?.cost_usd || 0))
            : cleanFloat(
                incomingCostARS != null && rate > 0
                  ? incomingCostARS / rate
                  : Number(existingCost?.cost_usd || 0)
              );

        const costARS =
          incomingCostARS != null && incomingCostARS > 0
            ? cleanFloat(incomingCostARS)
            : priceCurrency === 'USD' && costUSD > 0
            ? cleanFloat(costUSD * rate)
            : cleanFloat(Number(existingCost?.cost_ars || 0));

        let profitMargin = incomingMargin;
        if (profitMargin == null) {
          if (incomingPriceARS != null && incomingPriceARS > 0 && costARS > 0) {
            profitMargin = cleanFloat(((incomingPriceARS - costARS) / costARS) * 100);
          } else if (existingCost?.profit_margin != null) {
            profitMargin = Number(existingCost.profit_margin);
          } else {
            profitMargin = 15;
          }
        } else {
          profitMargin = cleanFloat(profitMargin);
        }

        const priceARS =
          incomingPriceARS != null && incomingPriceARS > 0
            ? cleanFloat(incomingPriceARS)
            : costARS > 0
            ? cleanFloat(costARS * (1 + profitMargin / 100))
            : cleanFloat(Number(existing?.price_ars || 0));

        const priceUSD =
          priceCurrency === 'USD' && costUSD > 0
            ? cleanFloat(costUSD * (1 + profitMargin / 100))
            : rate > 0 && priceARS > 0
            ? cleanFloat(priceARS / rate)
            : cleanFloat(Number(existing?.price_usd || 0));

        const stockQuantity = Math.max(
          0,
          cleanFloat(
            row.stockQuantity != null && Number.isFinite(Number(row.stockQuantity))
              ? Number(row.stockQuantity)
              : Number(existing?.stock_quantity || 0)
          )
        );

        const category = (row.category || existing?.category || 'VARIOS').trim() || 'VARIOS';

        // CRITICAL: Never overwrite existing image_url, description, specs, subcategory, min_wholesale_qty or created_at
        productUpserts.push({
          id: targetId,
          name,
          category,
          subcategory: existing?.subcategory ?? null,
          description: existing?.description ?? '',
          specs: Array.isArray(existing?.specs) ? existing.specs : [],
          price_usd: priceUSD,
          price_ars: priceARS,
          price_currency: priceCurrency,
          in_stock: stockQuantity > 0,
          stock_quantity: stockQuantity,
          min_wholesale_qty: Number(existing?.min_wholesale_qty) || 1,
          image_url: existing?.image_url || DEFAULT_PRODUCT_IMAGE,
          created_at: existing?.created_at || now,
          updated_at: now,
        });

        costUpserts.push({
          product_id: targetId,
          cost_usd: costUSD,
          cost_ars: costARS,
          profit_margin: profitMargin,
          dollar_rate_key: rateKey,
          cost_currency: priceCurrency,
          updated_at: now,
        });
      }

      if (productUpserts.length > 0) {
        await batchUpsert(supabaseUrl, serviceRoleKey, 'products', 'id', productUpserts);
        await batchUpsert(supabaseUrl, serviceRoleKey, 'product_costs', 'product_id', costUpserts);
      }

      return res.status(200).json({
        ok: true,
        syncedCount: productUpserts.length,
        assignedIds,
      });
    }

    // 5. UPLOAD PHOTO FROM SHEETS (Drive / Google Photos -> Supabase Storage)
    if (action === 'upload_photo') {
      const productId = typeof body.productId === 'string' ? body.productId.trim() : '';
      const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
      const mimeType =
        typeof body.mimeType === 'string' && body.mimeType.startsWith('image/')
          ? body.mimeType
          : 'image/jpeg';
      const forceOverwrite = Boolean(body.forceOverwrite);

      if (!productId || !imageBase64) {
        return res.status(400).json({ ok: false, error: 'Falta productId o imageBase64.' });
      }

      // Check existing product image to protect custom uploaded photos unless explicitly changed
      const checkRes = await supabaseRest<Array<{ id: string; image_url?: string | null }>>(
        supabaseUrl,
        serviceRoleKey,
        `products?select=id,image_url&id=eq.${encodeURIComponent(productId)}&limit=1`
      );
      if (!checkRes.ok || !checkRes.data || checkRes.data.length === 0) {
        return res.status(404).json({ ok: false, error: 'Producto no encontrado en Supabase.' });
      }

      const currentUrl = checkRes.data[0].image_url;
      if (!forceOverwrite && !isPlaceholderImage(currentUrl)) {
        return res.status(200).json({ ok: true, skipped: true, imageUrl: currentUrl });
      }

      const ext =
        mimeType.includes('png')
          ? 'png'
          : mimeType.includes('webp')
          ? 'webp'
          : 'jpg';
      const safeId = productId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const filePath = `products/sheets_${safeId}_${Date.now()}.${ext}`;
      const binaryBuffer = decodeBase64ToArrayBuffer(imageBase64);

      if (binaryBuffer.byteLength > 5 * 1024 * 1024) {
        return res.status(413).json({ ok: false, error: 'Imagen supera el límite de 5MB.' });
      }

      const uploadRes = await fetch(
        `${supabaseUrl}/storage/v1/object/product-images/${filePath}`,
        {
          method: 'POST',
          headers: buildSupabaseAdminHeaders(serviceRoleKey, {
            'Content-Type': mimeType,
            'x-upsert': 'true',
          }),
          body: binaryBuffer,
        }
      );

      if (!uploadRes.ok) {
        const errText = await uploadRes.text();
        return res.status(502).json({
          ok: false,
          error: `Error subiendo imagen a Supabase Storage: ${errText}`,
        });
      }

      const publicUrl = `${supabaseUrl}/storage/v1/object/public/product-images/${filePath}`;
      const updateRes = await supabaseRest(
        supabaseUrl,
        serviceRoleKey,
        `products?id=eq.${encodeURIComponent(productId)}`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: { image_url: publicUrl, updated_at: new Date().toISOString() },
        }
      );

      if (!updateRes.ok) {
        return res.status(502).json({
          ok: false,
          error: `Imagen subida pero falló actualizar image_url: ${updateRes.error}`,
        });
      }

      return res.status(200).json({ ok: true, imageUrl: publicUrl });
    }

    return res.status(400).json({ ok: false, error: `Acción no soportada: ${action}` });
  } catch (err) {
    console.error('[sync-from-sheets] Error:', err);
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Error interno de sincronización.',
    });
  }
}
