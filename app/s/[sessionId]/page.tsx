import type { Metadata } from 'next';
import PassportRoom, { type AuthMode } from '@/components/passport-room';
export const metadata:Metadata={referrer:'no-referrer',robots:{index:false,follow:false}};
export default async function Page({params}:{params:Promise<{sessionId:string}>}){
  const authMode:AuthMode=process.env.FITCHECK_LOGIN_MODE==='google'?'google':'otp';
  return <PassportRoom sessionId={(await params).sessionId} authMode={authMode}/>;
}
