interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface B2bProfileRow {
  id: string;
  business_name?: string | null;
  cuit?: string | null;
  email?: string | null;
}

interface OrderDbRow {
  id: string;
  order_number?: string | null;
  user_id?: string | null;
  user_business_name?: string | null;
  customer_name?: string | null;
  customer_cuit?: string | null;
  customer_phone?: string | null;
  shipping_address?: string | null;
  notes?: string | null;
  items?: unknown;
  total_usd?: number | null;
  total_ars?: number | null;
  delivery_method?: string | null;
  invoice_type?: string | null;
  status?: string | null;
  date?: string | null;
}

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

const buildSupabaseAdminHeaders = (
  serviceKey: string,
  extra: Record<string, string> = {}
): Record<string, string> => {
  const headers: Record<string, string> = {
    apikey: serviceKey,
    ...extra,
  };
  if (!serviceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
};

const normalizeCuit = (val?: string | null): string =>
  String(val || '')
    .replace(/[^0-9]/g, '')
    .trim();

const normalizeText = (val?: string | null): string =>
  String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const supabaseUrl = (getEnv('SUPABASE_URL') || getEnv('VITE_SUPABASE_URL')).replace(/\/+$/, '');
  const supabaseAnonKey = getEnv('SUPABASE_ANON_KEY') || getEnv('VITE_SUPABASE_ANON_KEY');
  const serviceRoleKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return res.status(503).json({
      ok: false,
      error: 'Variables de Supabase no configuradas en el servidor.',
    });
  }

  const authHeader = getHeader(req.headers, 'authorization');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ ok: false, error: 'Sesión requerida.' });
  }

  try {
    // 1. Verify authenticated user JWT against Supabase Auth
    const authRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!authRes.ok) {
      return res.status(401).json({ ok: false, error: 'Sesión inválida o expirada.' });
    }

    const authUser = (await authRes.json()) as {
      id?: string;
      email?: string;
      user_metadata?: { business_name?: string; cuit?: string };
    };

    const authUserId = (authUser.id || '').trim();
    const authEmail = (authUser.email || '').trim().toLowerCase();

    if (!authUserId && !authEmail) {
      return res.status(401).json({ ok: false, error: 'Usuario no identificado.' });
    }

    // 2. Look up verified B2B profile(s) in b2b_users for this authenticated user
    const adminHeaders = buildSupabaseAdminHeaders(serviceRoleKey, {
      'Content-Type': 'application/json',
    });

    const profileFilters: string[] = [];
    if (authUserId) profileFilters.push(`id.eq.${authUserId}`);
    if (authEmail) profileFilters.push(`email.ilike.${authEmail}`);

    const profileRes = await fetch(
      `${supabaseUrl}/rest/v1/b2b_users?select=id,business_name,cuit,email&or=(${encodeURIComponent(
        profileFilters.join(',')
      )})`,
      { method: 'GET', headers: adminHeaders }
    );

    const profiles: B2bProfileRow[] = profileRes.ok
      ? ((await profileRes.json()) as B2bProfileRow[])
      : [];

    // Build verified identity sets for this user ONLY
    const allowedUserIds = new Set<string>();
    const allowedCuits = new Set<string>();
    const allowedNames = new Set<string>();

    if (authUserId) allowedUserIds.add(authUserId);
    const metaCuit = normalizeCuit(authUser.user_metadata?.cuit);
    if (metaCuit.length >= 7) allowedCuits.add(metaCuit);
    const metaBiz = normalizeText(authUser.user_metadata?.business_name);
    if (metaBiz && metaBiz !== 'consumidor final') allowedNames.add(metaBiz);

    for (const prof of profiles) {
      if (prof.id) allowedUserIds.add(String(prof.id).trim());
      const normCuit = normalizeCuit(prof.cuit);
      if (normCuit.length >= 7) allowedCuits.add(normCuit);
      const normName = normalizeText(prof.business_name);
      if (normName && normName !== 'consumidor final') allowedNames.add(normName);
    }

    // 3. Fetch orders in pages and filter strictly server-side to this user's verified identities
    //    (Avoids PostgREST .or() syntax breaks on commas/parens and handles formatted vs unformatted CUITs)
    const matchedOrders: OrderDbRow[] = [];
    const pageSize = 1000;
    let offset = 0;

    while (true) {
      const ordersRes = await fetch(
        `${supabaseUrl}/rest/v1/orders?select=*&order=date.desc&limit=${pageSize}&offset=${offset}`,
        { method: 'GET', headers: adminHeaders }
      );

      if (!ordersRes.ok) {
        const errText = await ordersRes.text();
        console.error('[api/my-orders] Error fetching orders:', errText);
        return res.status(502).json({ ok: false, error: 'Error al consultar historial de pedidos.' });
      }

      const page = (await ordersRes.json()) as OrderDbRow[];
      for (const row of page) {
        const rowUid = String(row.user_id || '').trim();
        const rowCuit = normalizeCuit(row.customer_cuit);
        const rowBiz = normalizeText(row.user_business_name);
        const rowBuyer = normalizeText(row.customer_name);

        const matchesId = Boolean(rowUid && allowedUserIds.has(rowUid));
        const matchesCuit = Boolean(rowCuit.length >= 7 && allowedCuits.has(rowCuit));
        const matchesName = Boolean(
          (rowBiz && allowedNames.has(rowBiz)) || (rowBuyer && allowedNames.has(rowBuyer))
        );

        if (matchesId || matchesCuit || matchesName) {
          matchedOrders.push(row);
        }
      }

      if (page.length < pageSize) break;
      offset += pageSize;
    }

    return res.status(200).json({
      ok: true,
      orders: matchedOrders,
      count: matchedOrders.length,
    });
  } catch (err) {
    console.error('[api/my-orders] Unexpected error:', err);
    return res.status(500).json({ ok: false, error: 'Error interno al cargar el historial.' });
  }
}
