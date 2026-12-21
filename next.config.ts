import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ['192.168.1.11'],
  typescript: { tsconfigPath: './tsconfig.json' },
};

export default nextConfig;
