import GuestMenuClient from './GuestMenuClient';

export const dynamic = 'force-dynamic';

export default async function GuestMenuPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <GuestMenuClient key={token} token={token} />;
}
