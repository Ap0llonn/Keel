/** Static export: the CLI's local server hosts these files and the /api routes. */
const config = {
  output: 'export',
  images: { unoptimized: true },
  // During `npm run dev -w apps/web`, forward API calls to a running `slice-planner` (port 4400).
  ...(process.env.NODE_ENV === 'development'
    ? { async rewrites() { return [{ source: '/api/:path*', destination: 'http://127.0.0.1:4400/api/:path*' }]; } }
    : {}),
};
export default config;
