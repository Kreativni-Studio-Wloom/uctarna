export const QUICK_SALE_PRODUCT_ID_PREFIX = 'quick-sale-';

export function isQuickSaleProductId(productId: string | null | undefined): boolean {
  return typeof productId === 'string' && productId.startsWith(QUICK_SALE_PRODUCT_ID_PREFIX);
}
