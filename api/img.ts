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

const extractQueryParam = (req: ApiRequest, key: string): string => {
  const q = req.query?.[key];
  if (typeof q === 'string') return q.trim();
  if (Array.isArray(q) && q[0]) return q[0].trim();

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://www.mayoristamp.com.ar');
      return (parsed.searchParams.get(key) || '').trim();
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

const resolveGoogleShareImage = async (rawUrl: string): Promise<Response | null> => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();

  // 1. Google Drive share link -> thumbnail or direct view
  if (host === 'drive.google.com') {
    const fileIdMatch =
      rawUrl.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
      rawUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
    if (!fileIdMatch || !fileIdMatch[1]) return null;
    const fileId = fileIdMatch[1];

    const thumbRes = await fetch(
      `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1200`,
      { redirect: 'follow' }
    );
    if (thumbRes.ok && (thumbRes.headers.get('content-type') || '').startsWith('image/')) {
      return thumbRes;
    }

    const directRes = await fetch(
      `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`,
      { redirect: 'follow' }
    );
    if (directRes.ok && (directRes.headers.get('content-type') || '').startsWith('image/')) {
      return directRes;
    }
    return null;
  }

  // 2. Google Photos share link -> extract og:image from HTML page
  if (host === 'photos.app.goo.gl' || host === 'photos.google.com') {
    const pageRes = await fetch(rawUrl, {
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; MPDistribucionesBot/1.0; +https://www.mayoristamp.com.ar)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!pageRes.ok) return null;

    const html = await pageRes.text();
    const ogMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);

    if (!ogMatch || !ogMatch[1]) return null;

    const resolvedRaw = ogMatch[1]
      .replace(/&amp;/g, '&')
      .replace(/=w\d+[^"'&\s]*/i, '=w1200');

    let imgParsed: URL;
    try {
      imgParsed = new URL(resolvedRaw);
    } catch {
      return null;
    }

    // Strictly allow only Google Photos CDN hostnames
    if (
      imgParsed.protocol !== 'https:' ||
      !imgParsed.hostname.toLowerCase().endsWith('.googleusercontent.com')
    ) {
      return null;
    }

    const imgRes = await fetch(imgParsed.toString(), { redirect: 'follow' });
    if (imgRes.ok && (imgRes.headers.get('content-type') || '').startsWith('image/')) {
      return imgRes;
    }
    return null;
  }

  return null;
};

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).end('Method Not Allowed');
    return;
  }

  const externalUrl = extractQueryParam(req, 'u');
  const rawPath = extractQueryParam(req, 'p');

  try {
    // Mode A: Resolve Google Photos / Google Drive share link -> real cached image
    if (externalUrl) {
      const upstreamRes = await resolveGoogleShareImage(externalUrl);
      if (!upstreamRes) {
        res.setHeader('Cache-Control', 'public, s-maxage=300');
        res.status(404).end('Image not found');
        return;
      }

      const contentType = upstreamRes.headers.get('content-type') || 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader(
        'Cache-Control',
        'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400'
      );
      res.setHeader('CDN-Cache-Control', 'public, s-maxage=604800, stale-while-revalidate=86400');
      res.setHeader(
        'Vercel-CDN-Cache-Control',
        'public, s-maxage=604800, stale-while-revalidate=86400'
      );

      if (req.method === 'HEAD') {
        res.status(200).end();
        return;
      }

      const arrayBuffer = await upstreamRes.arrayBuffer();
      res.status(200).end(new Uint8Array(arrayBuffer));
      return;
    }

    // Mode B: Supabase Storage public product-images proxy with 30-day Edge cache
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
