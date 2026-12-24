'use client';
import { useEffect, useRef, useState } from 'react';
import { averageLuma, checkFrame, ISSUE_TEXT, TurnTracker } from '@/lib/scan-coach';
import { girthsFromSamples, widthsFromMask, type Girths, type TurnSample } from '@/lib/turn-girth';
import { Icon } from '@/components/icons';
import styles from './scan.module.css';
export type Capture={fit:Girths & {heightCm:number}; photo:string};

export default function Scan({onDone,onBack,capturePhoto=true}:{onDone:(c:Capture)=>void;onBack:()=>void;capturePhoto?:boolean}) {
  const video=useRef<HTMLVideoElement>(null), generation=useRef(0), release=useRef(()=>{});
  const [phase,setPhase]=useState(0);
  const [height,setHeight]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[line,setLine]=useState('');
  useEffect(()=>()=>{generation.current++;release.current();},[]);
  async function start(){
    const heightCm=Number(height); if(!Number.isFinite(heightCm)||heightCm<120||heightCm>220){setError('Enter a height between 120 and 220 centimetres.');return;}
    const g=++generation.current;setError('');setPhase(0);setBusy(true);setLine('Opening your camera…');
    let stream:MediaStream|undefined,pose:Awaited<ReturnType<typeof createPose>>|undefined,frame=0;
    const close=()=>{cancelAnimationFrame(frame);stream?.getTracks().forEach(t=>t.stop());pose?.close();pose=undefined;};release.current=close;
    function failed(message:string){close();if(g!==generation.current)return;setError(message);setBusy(false);}
    try {if(!video.current){close();return;}stream=await openCamera(video.current);
      if(g!==generation.current||!video.current){close();return;}const v=video.current;setLine('Preparing the body check…');
      const {FilesetResolver}=await import('@mediapipe/tasks-vision'); const files=await FilesetResolver.forVisionTasks('/mediapipe');
      if(g!==generation.current){close();return;}pose=await createPose(files);if(g!==generation.current){close();return;}
      const turn=new TurnTracker(),samples:TurnSample[]=[];let photo='',luma:number|null=null,last=-1,frames=0;const deadline=performance.now()+120_000;
      const c=document.createElement('canvas');c.width=c.height=24;const ctx=c.getContext('2d',{willReadFrequently:true});
      function tick(){if(g!==generation.current||!pose)return;try{
        if(performance.now()>deadline){failed('The turn timed out. Check your lighting and try again.');return;}
        if(v.readyState>=2&&last!==v.currentTime){last=v.currentTime;
          if(ctx&&frames++%12===0){ctx.drawImage(v,0,0,24,24);luma=averageLuma(ctx.getImageData(0,0,24,24).data);}
          const result=pose.detectForVideo(v,performance.now());try{const check=checkFrame(result.landmarks,v.videoWidth,v.videoHeight,luma);
            setPhase(turn.stage);
            setLine(check.issue?ISSUE_TEXT[check.issue]:!turn.ready?'Hold still facing the camera.':['Turn slowly to your left until you are side-on.','Keep turning until your back faces the camera.','Keep turning to show your other side.','Finish facing the camera again.','Turn complete.'][turn.stage]);
            if(!check.issue&&check.width!==null){if(!turn.ready&&check.facing&&check.faceVisible)turn.learn(check.width);if(turn.ready)turn.update(check);
              const m=result.segmentationMasks?.[0];if(m){const mask=Uint8Array.from(m.getAsFloat32Array(),p=>p>=0.5?1:0);const widths=widthsFromMask(mask,m.width,m.height,heightCm);if(widths)samples.push({facing:check.facing,face:check.faceVisible,widths});}
              if(capturePhoto&&!photo&&check.facing&&check.faceVisible)photo=snapshot(v);
            }
          }finally{result.close();}
          if(turn.stage>=4){const girths=girthsFromSamples(samples);if(!girths){failed('We need a clearer side view. Please turn again.');return;}close();onDone({fit:{heightCm,...girths},photo});return;}
        }frame=requestAnimationFrame(tick);
      }catch{failed('The body check stopped. Try again in better light.');}}
      frame=requestAnimationFrame(tick);
    }catch{failed('The camera could not start. Check camera permission and try again.');}
  }
  // Camera chrome and form follow collect/app (see artifacts/fitcheck-design-language.md).
  return <main className={busy?styles.cam:styles.app}>
    <video ref={video} className={styles.video} hidden={!busy} muted playsInline autoPlay/>
    {busy?<>
      <div className={styles.guide} aria-hidden="true"><i className={styles.tl}/><i className={styles.tr}/><i className={styles.bl}/><i className={styles.br}/><span className={styles.head}>Head</span><span className={styles.feet}>Feet</span></div>
      <div className={styles.top}>
        <button type="button" className={styles.iconBtn} onClick={onBack} aria-label="Back"><Icon name="close" size={22}/></button>
        <span className={styles.pill}><i className={phase>0?styles.dotOn:styles.dot} aria-hidden="true"/>Turn {phase} of 4</span>
        <span className={styles.spacer}/>
      </div>
      <div className={styles.bottom}>
        <div className={styles.track} aria-hidden="true">{[1,2,3,4].map(n=><span key={n} className={phase>=n?styles.on:undefined}/>)}</div>
        <p role="status" className={styles.instruction}>{line}</p>
      </div>
    </>:<>
      <header className={styles.nav}>
        <button type="button" className={styles.navBtn} onClick={onBack} aria-label="Back"><Icon name="back" size={22}/></button>
        <span className={styles.mark}>Fitcheck</span><span className={styles.spacer}/>
      </header>
      <section className={styles.content}>
        <h1 className={styles.title}>Measure with one turn</h1>
        <p className={styles.lede}>Stand back so your head and feet are visible. Your video stays on this phone.</p>
        <label className={styles.field}><span className={styles.label}>Your height</span>
          <span className={styles.unit}><input aria-label="Height in centimetres" inputMode="decimal" autoComplete="off" value={height} onChange={e=>setHeight(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void start();}}/><em>cm</em></span>
        </label>
        {error&&<p role="alert" className={styles.error}>{error}</p>}
      </section>
      <div className={styles.dock}><button type="button" className={styles.primary} onClick={()=>void start()}>Open the camera</button></div>
    </>}
  </main>;
}
/**
 * Ask in landscape numbers even on an upright phone: phones only have landscape presets and rotate the picture to
 * match how they are held, so this gives the full-height portrait view. Asking for 720x1280 returns a 16:9 picture
 * that only covers a narrow band, so the shopper has to stand far back. If an upright phone still gives a wide
 * picture, try the portrait numbers once and keep whichever is upright.
 */
async function openCamera(v:HTMLVideoElement):Promise<MediaStream>{
  const ask=(w:number,h:number)=>navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:w},height:{ideal:h}},audio:false});
  const attach=async(s:MediaStream)=>{v.srcObject=s;await v.play();if(!v.videoWidth)await new Promise<void>(r=>{const t=setTimeout(r,2500);v.addEventListener('resize',()=>{clearTimeout(t);r();},{once:true});});return s;};
  const first=await attach(await ask(1280,720));
  const upright=window.innerHeight>window.innerWidth&&window.matchMedia('(pointer: coarse)').matches;
  if(!upright||v.videoHeight>=v.videoWidth)return first;
  first.getTracks().forEach(t=>t.stop());
  try{const second=await attach(await ask(720,1280));if(v.videoHeight>v.videoWidth)return second;second.getTracks().forEach(t=>t.stop());}catch{/* fall back to the wide picture */}
  return attach(await ask(1280,720));
}
function snapshot(v:HTMLVideoElement){const c=document.createElement('canvas');c.width=768;c.height=1152;const ctx=c.getContext('2d');if(!ctx)return '';const s=Math.max(c.width/v.videoWidth,c.height/v.videoHeight);ctx.drawImage(v,(c.width-v.videoWidth*s)/2,(c.height-v.videoHeight*s)/2,v.videoWidth*s,v.videoHeight*s);return c.toDataURL('image/jpeg',0.75);}
async function createPose(files:Awaited<ReturnType<(typeof import('@mediapipe/tasks-vision'))['FilesetResolver']['forVisionTasks']>>){const {PoseLandmarker}=await import('@mediapipe/tasks-vision');const opts=(delegate:'GPU'|'CPU')=>({baseOptions:{modelAssetPath:'/mediapipe/pose_landmarker_lite.task',delegate},runningMode:'VIDEO' as const,numPoses:2,outputSegmentationMasks:true});try{return await PoseLandmarker.createFromOptions(files,opts('GPU'));}catch{return PoseLandmarker.createFromOptions(files,opts('CPU'));}}
