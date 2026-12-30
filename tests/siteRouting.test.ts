import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'

function visit(host: string, path = '/', signedIn = false) {
  return middleware(new NextRequest('https://' + host + path, {
    headers: { host, cookie: signedIn ? 'uctarna_app=1' : '' },
  })).headers
}

describe('Vstup do Účtárny', () => {
  for (const host of ['uctarna.eu', 'www.uctarna.eu']) {
    it(host + ' nabídne hostům představení a přihlášeným pokladnu', () => {
      expect(visit(host).get('x-middleware-rewrite')).toBe('https://' + host + '/predstaveni/index.html')
      expect(visit(host, '/', true).get('location')).toBe('https://app.uctarna.eu/')
      expect(visit(host, '/predstaveni', true).get('x-middleware-next')).toBe('1')
    })
    for (const path of ['/?login=1', '/?registrace=1', '/?registrace=1&plan=month', '/?registrace=1&plan=year', '/?redirect=%2Fstore%2F123', '/store/123?view=katalog']) {
      it(host + path + ' zachová cíl', () => {
        expect(visit(host, path).get('location')).toBe('https://app.uctarna.eu' + path)
      })
    }
  }
  it('nepřesměruje aplikaci ani věrnostní karty zpět na sebe', () => {
    for (const host of ['app.uctarna.eu', 'vernostni.uctarna.eu', 'localhost']) {
      expect(visit(host, '/', true).get('x-middleware-next')).toBe('1')
    }
  })
})
