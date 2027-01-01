import { z } from 'zod';
import { isValidIco } from '@/lib/legal';

export const QR_TERMS = '1.1';
export const sellerSchema = z.object({
  name: z.string().trim().min(2).max(160),
  ico: z
    .string()
    .trim()
    .regex(/^\d{8}$/)
    .refine(isValidIco),
  address: z.string().trim().min(5).max(240),
  register: z.string().trim().min(3).max(160),
  email: z.string().trim().email().max(200),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d ]{9,20}$/)
    .refine((v) => v.replace(/\D/g, '').length >= 9),
});
export type Seller = z.infer<typeof sellerSchema>;
export type QrAgreement = { version: string; at: string; by: string; seller: Seller };
export function readAgreement(value: unknown): QrAgreement | undefined {
  const result = z
    .object({
      version: z.literal(QR_TERMS),
      at: z.string().datetime(),
      by: z.string().min(1),
      seller: sellerSchema,
    })
    .safeParse(value);
  return result.success ? result.data : undefined;
}
