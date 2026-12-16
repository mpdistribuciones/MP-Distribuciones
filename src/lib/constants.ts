// Constantes globales de la aplicación MP Distribuciones

// Servido directo desde Vercel CDN (0 bytes de Supabase Storage Egress)
export const DEFAULT_PRODUCT_IMAGE = '/mp-logo-placeholder.png';

export const LOCAL_FALLBACK_IMAGE = '/logo.png';

const SUPABASE_STORAGE_PUBLIC_REGEX =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/product-images\/([^?#]+)/i;

const GOOGLE_SHARE_PHOTO_REGEX =
  /^https:\/\/(photos\.app\.goo\.gl|photos\.google\.com|drive\.google\.com)\//i;

/**
 * Resuelve la URL de visualización de una imagen de producto:
 * - Placeholders -> /mp-logo-placeholder.png (estático en Vercel)
 * - Fotos de Supabase Storage -> /api/img?p=... en producción (cacheado 30 días en Vercel Edge,
 *   calidad 100% original byte por byte, reduciendo ~99% el Cached Egress de Supabase)
 * - Links compartidos de Google Photos / Drive -> /api/img?u=... (extrae y cachea la imagen real)
 * - En localhost (vite dev) -> URL directa de Supabase para no depender de Vercel Functions
 */
export const resolveProductImageUrl = (url?: string | null): string => {
  const clean = (url || '').trim();
  if (!clean || clean.includes('mp-logo-placeholder.png') || clean.includes('unsplash.com')) {
    return DEFAULT_PRODUCT_IMAGE;
  }

  const isLocalDev =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  const match = clean.match(SUPABASE_STORAGE_PUBLIC_REGEX);
  if (match && match[1]) {
    if (isLocalDev) {
      return clean;
    }

    try {
      const decodedPath = decodeURIComponent(match[1]);
      return `/api/img?p=${encodeURIComponent(decodedPath)}`;
    } catch {
      return `/api/img?p=${encodeURIComponent(match[1])}`;
    }
  }

  if (GOOGLE_SHARE_PHOTO_REGEX.test(clean) && !isLocalDev) {
    return `/api/img?u=${encodeURIComponent(clean)}`;
  }

  return clean;
};
