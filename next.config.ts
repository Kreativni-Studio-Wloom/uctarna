import type { NextConfig } from 'next'

/** Zákaznické stránky věrnostních karet běží na vlastní doméně, soubory mají pod /vernostni. */
const CARDS_HOST = 'vernostni.uctarna.eu'
/** Domény pokladny (regulární výraz pro `has`). */
const POS_HOSTS = '((?:www|app)\\.)?uctarna\\.eu|uctarna\\.vercel\\.app'
const LOYALTY_FONTS = ['./public/fonts/loyalty/*.woff']

if (process.env.VERCEL === '1') {
  const env = process.env
  const sandbox = env.VERCEL_PROJECT_ID === 'prj_gnoMy8KWH3Pqe0KRl6LENITUoh4a'
  const production = env.VERCEL_PROJECT_ID === 'prj_LC0Jwb2sTWOryzisrhEwvFoDRteq' && env.VERCEL_ENV === 'production'
  const project = sandbox ? 'uctarna-sandbox-7f29' : 'prodejni-system-uctarna'
  if ((!production && !sandbox) || env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== project ||
      JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_KEY || '{}').project_id !== project ||
      env.FIRESTORE_EMULATOR_HOST || env.NEXT_PUBLIC_FIREBASE_EMULATORS === '1')
    throw Error('Invalid Firebase deployment target')
  if (production && !(env.NEXT_PUBLIC_BILLING_MODE === 'pending' ||
      (env.NEXT_PUBLIC_BILLING_MODE === 'live' && env.STRIPE_SECRET_KEY?.startsWith('sk_live_') &&
       env.STRIPE_WEBHOOK_SECRET && env.STRIPE_APP_URL === 'https://app.uctarna.eu')))
    throw Error('Invalid production billing configuration')
}

const nextConfig: NextConfig = {
  ...(process.env.NEXT_PUBLIC_FIREBASE_EMULATORS === '1' ? { devIndicators: false as const } : {}),
  // Volitelně vlastní výstupní složka – dva dev servery ve stejné složce si jinak přepisují .next.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // Odstraněno output: 'export' - aplikace je dynamická s Firebase
  // trailingSlash: true, // Také odstraněno pro lepší kompatibilitu

  experimental: {
    optimizePackageImports: ['lucide-react', 'date-fns', 'framer-motion'],
  },
  
  // Optimalizace obrázků
  images: {
    unoptimized: true, // Sníží náklady na optimalizaci a stabilizuje build na Vercelu
  },
  
  // Obrázky karet a plakáty se kreslí na serveru, písma proto musí být součástí funkcí.
  outputFileTracingIncludes: {
    '/api/loyalty/**': LOYALTY_FONTS,
    '/api/products/extract': [
      './node_modules/@tesseract.js-data/ces/4.0.0_best_int/*',
      './node_modules/tesseract.js/src/**/*',
      './node_modules/tesseract.js-core/*-lstm.wasm',
      './node_modules/tesseract.js-core/*-lstm.js',
      './node_modules/{wasm-feature-detect,bmp-js,is-url,regenerator-runtime}/**/*',
    ],
    '/api/mcp': LOYALTY_FONTS,
    '/api/mcp/**': LOYALTY_FONTS,
  },
  serverExternalPackages: ['sharp', 'web-push', 'tesseract.js'],

  // Karty zákazníků žijí jen na své doméně, na doméně pokladny se neotevřou.
  // Výjimka je náhled v editoru karet: rámeček musí být ze stejné adresy jako administrace.
  async redirects() {
    const has = [{ type: 'host' as const, value: POS_HOSTS }]
    return [
      { source: '/vernostni', has, destination: `https://${CARDS_HOST}/`, permanent: false },
      { source: '/vernostni/:path((?!nahled$|manifest\\.webmanifest$).+)', has, destination: `https://${CARDS_HOST}/:path`, permanent: false },
    ]
  },

  async rewrites() {
    const has = [{ type: 'host' as const, value: CARDS_HOST }]
    return {
      beforeFiles: [
        // Vše kromě API, souborů Next.js a statických souborů. /vernostni/… na této doméně neexistuje.
        { source: '/:path((?!api/|_next/|fonts/|karta-sw\\.js).+)', has, destination: '/vernostni/:path' },
        // Až druhé: přepisy na sebe navazují a výsledek „/vernostni“ by první pravidlo přepsalo znovu.
        { source: '/', has, destination: '/vernostni' },
      ],
      // Prezentační stránka: čisté statické soubory v public/predstaveni, bez kódu pokladny i karet.
      afterFiles: [{ source: '/predstaveni', destination: '/predstaveni/index.html' }],
      fallback: [],
    }
  },

  // PWA podpora
  async headers() {
    return [
      { source: '/karta-sw.js', headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }] },
      { source: '/fonts/loyalty/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      {
        // Pokladnu ani kartu nesmí jít vložit do cizí stránky; náhled v editoru karet je ze stejné adresy.
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          },
        ],
      },
      {
        source: '/manifest.json',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          },
        ],
      },
    ]
  },
  
  // Komprese a optimalizace
  compress: true,
  poweredByHeader: false,

  // V repu je více historických lint chyb; build je nemá blokovat.
  eslint: {
    ignoreDuringBuilds: true,
  },
  
  // Environment proměnné - ponechat prázdné pro menší client bundle
  env: {},
  
  // Webpack konfigurace pro optimalizaci
  webpack: (config) => {
    // Firebase kompatibilita
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      net: false,
      tls: false,
    };
    
    return config;
  },
}

export default nextConfig
