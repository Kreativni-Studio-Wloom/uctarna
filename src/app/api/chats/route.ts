import { NextResponse } from 'next/server';
import { getUserChats } from '@/lib/firebase-admin';
import { authenticate } from '@/lib/eet/http';

export async function GET(req: Request) {
  try {
    const userId = await authenticate(req);
    if (!userId) {
      return NextResponse.json({ error: 'Přihlaste se znovu' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const storeId = searchParams.get('storeId');

    const chats = await getUserChats(userId);
    const filtered = storeId ? chats.filter((chat) => chat.storeId === storeId) : chats;

    return NextResponse.json({ chats: filtered }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('❌ Error fetching user chats:', error);
    return NextResponse.json({ error: 'Failed to load chats' }, { status: 500 });
  }
}
