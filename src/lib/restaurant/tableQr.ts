import { qrSvg } from '@/lib/loyalty/qr';

export const tableMenuUrl = (origin: string, token: string) => `${origin}/menu/${encodeURIComponent(token)}`;

export const tableQrSvg = (url: string) => qrSvg(url, { ecc: 'M', margin: 4, size: 220 });
