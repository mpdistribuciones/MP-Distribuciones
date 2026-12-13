interface ApiRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: Uint8Array | string) => void;
}

const getEnv = (key: string): string => {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return (proc?.env?.[key] || '').trim();
};

const extractPathParam = (req: ApiRequest): string => {
  const q = req.query?.p;
  if (typeof q === 'string') return q.trim();
  if (Array.isArray(q) && q[0]) return q[0].trim();

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://www.mayoristamp.com.ar');
      return (parsed.searchParams.get('p') || '').trim();
    } catch {
      return '';
    }
  }
  return '';
};

const isSafeStoragePath = (path: string): boolean => {
  if (!path || path.length > 300) return false;
  if (path.startsWith('/') || path.includes('..') || path.includes('\\')) return false;
  return /^[a-zA-Z0-9._/-]+$/.test(path);
};

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).end('Method Not Allowed');
    return;
  }

  const rawPath = extractPathParam(req);
  if (!isSafeStoragePath(rawPath)) {
    res.status(400).end('Invalid image path');
    return;
  }

  const supabaseUrl = (
    getEnv('SUPABASE_URL') ||
    getEnv('VITE_SUPABASE_URL') ||
    'https://ntalnljwhogbeaorhnlr.supabase.co'
  ).replace(/\/+$/, '');

  const encodedPath = rawPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  const upstreamUrl = `${supabaseUrl}/storage/v1/object/public/product-images/${encodedPath}`;

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    });

    if (!upstreamRes.ok) {
      res.setHeader('Cache-Control', 'public, s-maxage=300');
      res.status(upstreamRes.status === 404 ? 404 : 502).end('Image not found');
      return;
    }

    const contentType = upstreamRes.headers.get('content-type') || 'image/jpeg';
    if (!contentType.startsWith('image/')) {
      res.status(415).end('Unsupported media type');
      return;
    }

    // Serve exact original image bytes with 30-day Vercel Edge CDN cache & 1-year browser cache
    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Cache-Control',
      'public, max-age=31536000, s-maxage=2592000, stale-while-revalidate=86400, immutable'
    );
    res.setHeader('CDN-Cache-Control', 'public, s-maxage=2592000, stale-while-revalidate=86400');
    res.setHeader(
      'Vercel-CDN-Cache-Control',
      'public, s-maxage=2592000, stale-while-revalidate=86400'
    );

    if (req.method === 'HEAD') {
      res.status(200).end();
      return;
    }

    const arrayBuffer = await upstreamRes.arrayBuffer();
    res.status(200).end(new Uint8Array(arrayBuffer));
  } catch (err) {
    console.error('[api/img] Error fetching upstream image:', err);
    res.status(502).end('Upstream error');
  }
}
