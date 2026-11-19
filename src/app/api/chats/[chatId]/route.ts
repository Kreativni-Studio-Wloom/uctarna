import { NextResponse } from 'next/server';
import { getChatHistory } from '@/lib/firebase-admin';
import { authenticate } from '@/lib/eet/http';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ chatId: string }> }
) {
  try {
    const userId = await authenticate(req);
    if (!userId) {
      return NextResponse.json({ error: 'Přihlaste se znovu' }, { status: 401 });
    }

    const { chatId } = await params;
    const chat = await getChatHistory(chatId);

    if (!chat || chat.userId !== userId) {
      return NextResponse.json({ error: 'Chat not found' }, { status: 404 });
    }

    return NextResponse.json(chat, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('❌ Error fetching chat history:', error);
    return NextResponse.json({ error: 'Failed to load chat history' }, { status: 500 });
  }
}
