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

const escapeHtml = (input: string): string =>
  input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isValidEmail = (email: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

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

const buildApprovalEmailHtml = (businessName: string, portalUrl: string): string => {
  const safeName = escapeHtml(businessName);
  const safeUrl = escapeHtml(portalUrl);

  return `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Cuenta Mayorista Aprobada - MP Distribuciones</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
            <!-- Header -->
            <tr>
              <td style="background-color:#0f172a;padding:28px 32px;border-bottom:3px solid #2563eb;">
                <div style="font-size:19px;font-weight:800;letter-spacing:0.6px;color:#ffffff;">
                  MP DISTRIBUCIONES
                </div>
                <div style="font-size:12px;color:#94a3b8;margin-top:4px;">
                  Portal Mayorista de Tecnología · Rosario
                </div>
              </td>
            </tr>

            <!-- Body -->
            <tr>
              <td style="padding:32px;">
                <div style="display:inline-block;background-color:#ecfdf5;color:#047857;border:1px solid #a7f3d0;border-radius:999px;padding:6px 14px;font-size:12px;font-weight:700;letter-spacing:0.3px;">
                  ✓ CUENTA MAYORISTA APROBADA
                </div>

                <h1 style="margin:20px 0 12px 0;font-size:22px;line-height:1.3;font-weight:800;color:#0f172a;">
                  ¡Hola, ${safeName}!
                </h1>

                <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#334155;">
                  Te confirmamos que tu solicitud de alta fue <strong>aprobada</strong> por nuestro equipo. Tu cuenta mayorista ya se encuentra activa para operar en la tienda online.
                </p>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin:20px 0 24px 0;">
                  <tr>
                    <td style="padding:18px 20px;">
                      <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#64748b;margin-bottom:10px;">
                        ¿Qué podés hacer ahora?
                      </div>
                      <ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.7;color:#334155;">
                        <li>Consultar <strong>precios mayoristas en pesos ($ ARS)</strong> actualizados.</li>
                        <li>Ver stock disponible y descargar la lista de precios.</li>
                        <li>Armar y enviar tus pedidos mayoristas directamente desde la web.</li>
                      </ul>
                    </td>
                  </tr>
                </table>

                <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 auto 24px auto;">
                  <tr>
                    <td align="center" style="border-radius:10px;background-color:#2563eb;">
                      <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;">
                        Ingresar al Portal Mayorista
                      </a>
                    </td>
                  </tr>
                </table>

                <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">
                  Iniciá sesión con el email y la contraseña con los que te registraste. Si tenés alguna consulta, podés escribirnos por WhatsApp al
                  <a href="https://wa.me/5493413408439" style="color:#2563eb;font-weight:600;text-decoration:none;">+54 9 341 340-8439</a>.
                </p>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td style="background-color:#f8fafc;padding:18px 32px;border-top:1px solid #e2e8f0;text-align:center;">
                <div style="font-size:12px;font-weight:600;color:#475569;">
                  MP Distribuciones · San Nicolás 2277, Rosario, Santa Fe
                </div>
                <div style="font-size:11px;color:#94a3b8;margin-top:4px;">
                  <a href="${safeUrl}" style="color:#64748b;text-decoration:none;">www.mayoristamp.com.ar</a>
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const buildApprovalEmailText = (businessName: string, portalUrl: string): string =>
  [
    `¡Hola, ${businessName}!`,
    '',
    'Te confirmamos que tu cuenta mayorista en MP Distribuciones fue APROBADA y ya se encuentra activa.',
    '',
    'Ya podés iniciar sesión con tu email y contraseña para:',
    '- Consultar precios mayoristas en pesos ($ ARS) actualizados.',
    '- Ver stock disponible y descargar la lista de precios.',
    '- Armar y enviar tus pedidos directamente desde la web.',
    '',
    `Ingresar al portal: ${portalUrl}`,
    '',
    'Ante cualquier consulta, escribinos por WhatsApp al +54 9 341 340-8439.',
    '',
    'MP Distribuciones · San Nicolás 2277, Rosario, Santa Fe',
  ].join('\n');

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const resendApiKey = getEnv('RESEND_API_KEY');
  if (!resendApiKey) {
    return res.status(503).json({
      ok: false,
      error: 'RESEND_API_KEY no configurada en las variables de entorno de Vercel.',
    });
  }

  const supabaseUrl = getEnv('SUPABASE_URL') || getEnv('VITE_SUPABASE_URL');
  const supabaseAnonKey = getEnv('SUPABASE_ANON_KEY') || getEnv('VITE_SUPABASE_ANON_KEY');

  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(500).json({
      ok: false,
      error: 'Variables de Supabase no configuradas en el servidor.',
    });
  }

  // Verify Supabase Admin JWT
  const authHeader = getHeader(req.headers, 'authorization');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ ok: false, error: 'Token de autorización requerido.' });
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
      return res.status(401).json({ ok: false, error: 'Sesión de administrador inválida o expirada.' });
    }

    const authUser = (await authRes.json()) as {
      app_metadata?: { role?: string };
    };

    if (authUser?.app_metadata?.role !== 'admin') {
      return res.status(403).json({ ok: false, error: 'Permisos insuficientes.' });
    }
  } catch (err) {
    console.error('[send-approval-email] Error verificando JWT de Supabase:', err);
    return res.status(500).json({ ok: false, error: 'Error al verificar autenticación.' });
  }

  // Parse and validate payload
  let body: { to?: unknown; businessName?: unknown } = {};
  if (typeof req.body === 'string') {
    try {
      body = JSON.parse(req.body);
    } catch {
      return res.status(400).json({ ok: false, error: 'JSON inválido.' });
    }
  } else if (req.body && typeof req.body === 'object') {
    body = req.body as { to?: unknown; businessName?: unknown };
  }

  const toEmail = typeof body.to === 'string' ? body.to.trim() : '';
  const businessName =
    typeof body.businessName === 'string' && body.businessName.trim()
      ? body.businessName.trim().slice(0, 120)
      : 'Cliente Mayorista';

  if (!toEmail || !isValidEmail(toEmail)) {
    return res.status(400).json({ ok: false, error: 'Dirección de email destino inválida.' });
  }

  const fromEmail =
    getEnv('RESEND_FROM_EMAIL') || 'MP Distribuciones <ventas@mayoristamp.com.ar>';
  const replyTo = getEnv('RESEND_REPLY_TO');
  const portalUrl = getEnv('PUBLIC_PORTAL_URL') || 'https://www.mayoristamp.com.ar';

  const resendPayload: Record<string, unknown> = {
    from: fromEmail,
    to: [toEmail],
    subject: '¡Tu cuenta mayorista en MP Distribuciones fue aprobada!',
    html: buildApprovalEmailHtml(businessName, portalUrl),
    text: buildApprovalEmailText(businessName, portalUrl),
  };

  if (replyTo) {
    resendPayload.reply_to = replyTo;
  }

  try {
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(resendPayload),
    });

    const resendData = (await resendRes.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      name?: string;
    };

    if (!resendRes.ok) {
      console.error('[send-approval-email] Resend API error:', resendRes.status, resendData);
      return res.status(502).json({
        ok: false,
        error: resendData.message || 'Error al enviar correo a través de Resend.',
      });
    }

    return res.status(200).json({ ok: true, id: resendData.id });
  } catch (err) {
    console.error('[send-approval-email] Network error:', err);
    return res.status(502).json({ ok: false, error: 'Error de conexión con Resend.' });
  }
}
