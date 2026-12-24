/** @type {import('next').NextConfig} */
const nextConfig = {
  swcMinify: false,
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'isjsbwjxvpmmgwvvksit.supabase.co',
      }
    ],
  },
  async rewrites() {
    return [
      {
        source: '/iclock/:path*',
        destination: '/api/iclock/:path*',
      },
    ];
  },
};

module.exports = nextConfig;
