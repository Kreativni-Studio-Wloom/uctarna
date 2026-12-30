import { hasLoginIntent } from '@/lib/site'
import { NextRequest, NextResponse } from 'next/server'

export function middleware(request: NextRequest) {
  const { pathname, searchParams, search } = request.nextUrl
  const host = request.headers.get('host')?.split(':')[0]
  if (host === 'uctarna-sandbox-7f29.vercel.app' && pathname === '/predstaveni') {
    return NextResponse.rewrite(new URL('/predstaveni/index.html', request.url))
  }
  if (host === 'app.uctarna.eu' && pathname === '/predstaveni') {
    return NextResponse.redirect(new URL('/predstaveni' + search, 'https://uctarna.eu'))
  }
  if (host !== 'uctarna.eu' && host !== 'www.uctarna.eu') return NextResponse.next()
  if (pathname === '/predstaveni') return NextResponse.next()

  // Cookie pouze vybírá úvodní stránku. Přístup k datům vždy ověřuje Firebase.
  const openApp = pathname !== '/' || request.cookies.get('uctarna_app')?.value === '1' ||
    hasLoginIntent(searchParams)
  const page = request.nextUrl.clone()
  page.pathname = '/predstaveni/index.html'
  const response = openApp
    ? NextResponse.redirect(new URL('https://app.uctarna.eu' + pathname + search))
    : NextResponse.rewrite(page)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export const config = { matcher: ['/', '/predstaveni', '/store/:path*', '/pozvanka/:path*'] }
