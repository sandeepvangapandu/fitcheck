import PassportRoom, { type AuthMode } from '@/components/passport-room';
export const dynamic = 'force-dynamic';
export default function Home(){
  const authMode:AuthMode=process.env.FITCHECK_LOGIN_MODE==='google'?'google':'otp';
  return <PassportRoom authMode={authMode}/>;
}
