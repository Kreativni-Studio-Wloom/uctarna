import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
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
  
  // PWA podpora
  async headers() {
    return [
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
