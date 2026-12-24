import type { NextConfig } from 'next';
const nextConfig:NextConfig={reactStrictMode:true,async headers(){return [{source:'/:path*',headers:[{key:'Content-Security-Policy',value:"frame-ancestors 'none'; object-src 'none'; base-uri 'self'"},{key:'Referrer-Policy',value:'no-referrer'},{key:'Permissions-Policy',value:'camera=(self), microphone=()'}]}];}};
export default nextConfig;
