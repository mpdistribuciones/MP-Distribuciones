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

const ALLOWED_ACTIONS = new Set([
  'deduct_order_stock',
  'update_stock',
  'upsert_product',
  'update_dollar_rates',
]);

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const supabaseUrl = getEnv('SUPABASE_URL') || getEnv('VITE_SUPABASE_URL');
  const supabaseAnonKey = getEnv('SUPABASE_ANON_KEY') || getEnv('VITE_SUPABASE_ANON_KEY');

  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(500).json({ ok: false, error: 'Variables de Supabase no configuradas.' });
  }

  // Verify Supabase Admin JWT
  const authHeader = getHeader(req.headers, 'authorization');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ ok: false, error: 'Token de administrador requerido.' });
  }

  try {
    const authRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!authRes.ok) {
      return res.status(401).json({ ok: false, error: 'Sesión de administrador inválida.' });
    }

    const authUser = (await authRes.json()) as {
      app_metadata?: { role?: string };
    };

    if (authUser?.app_metadata?.role !== 'admin') {
      return res.status(403).json({ ok: false, error: 'Permisos insuficientes.' });
    }
  } catch (err) {
    console.error('[sync-to-sheets] Error verificando JWT:', err);
    return res.status(500).json({ ok: false, error: 'Error al verificar autenticación.' });
  }

  // If Sheets Web App is not configured yet, silently skip without breaking admin actions
  const webAppUrl = getEnv('GOOGLE_SHEETS_WEBAPP_URL');
  const syncSecret = getEnv('SHEETS_SYNC_SECRET');
  if (!webAppUrl || !syncSecret) {
    return res.status(200).json({
      ok: true,
      skipped: true,
      reason: 'GOOGLE_SHEETS_WEBAPP_URL o SHEETS_SYNC_SECRET aún no configuradas.',
    });
  }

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

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!ALLOWED_ACTIONS.has(action)) {
    return res.status(400).json({ ok: false, error: `Acción no permitida: ${action}` });
  }

  try {
    // Google Apps Script Web Apps often redirect POST -> 302 -> GET response body
    const gasRes = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        ...body,
        secret: syncSecret,
      }),
    });

    const rawText = await gasRes.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText);
    } catch {
      console.warn('[sync-to-sheets] Respuesta no-JSON de Apps Script:', rawText.slice(0, 300));
      return res.status(502).json({
        ok: false,
        error: 'Apps Script devolvió una respuesta inesperada (verificá el deploy como Web App).',
      });
    }

    if (!gasRes.ok || parsed.ok === false) {
      return res.status(502).json({
        ok: false,
        error: typeof parsed.error === 'string' ? parsed.error : 'Error al actualizar Google Sheets.',
      });
    }

    return res.status(200).json(parsed);
  } catch (err) {
    console.error('[sync-to-sheets] Network error:', err);
    return res.status(502).json({
      ok: false,
      error: 'No se pudo conectar con Google Sheets.',
    });
  }
}
