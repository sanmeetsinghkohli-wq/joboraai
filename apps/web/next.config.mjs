/** @type {import('next').NextConfig} */

const isDev = process.env.NODE_ENV !== 'production';

// Content-Security-Policy. Everything Jobora loads is same-origin: fonts come
// from next/font (self-hosted), APIs are this app's own routes, and the 3D
// landing scene uses blob: workers and data:/blob: textures. Next.js injects
// small inline bootstrap scripts, so 'unsafe-inline' is needed for scripts
// until nonce-based CSP is adopted; dev mode also needs 'unsafe-eval' for HMR.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ['upgrade-insecure-requests']),
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=(), payment=()' },
];

const nextConfig = {
  // Type-checking and linting run separately (npx tsc / next lint); the build
  // does not repeat them.
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },  // Old marketing URLs point at sections of the landing page. Real HTTP
  // redirects, so links, previews and search engines follow them.
  async redirects() {
    return [
      { source: '/pricing', destination: '/#pricing', permanent: true },
      { source: '/features', destination: '/#features', permanent: true },
      { source: '/how-it-works', destination: '/#how', permanent: true },
    ];
  },
};

export default nextConfig;
