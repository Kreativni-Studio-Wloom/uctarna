import { StoreShellSkeleton } from '@/components/ui/Skeleton';

/** Okamžitě po kliknutí na prodejnu – kostra stránky, než se načte kód a data. */
export default function Loading() {
  return <StoreShellSkeleton />;
}
