import s from './camera-guide.module.css';

const STEPS = [
  { title: 'Set up the phone', detail: 'Prop it upright at waist height, in even light, with a plain wall behind you.' },
  { title: 'Wear fitted clothes', detail: 'Loose kurtas, sarees and hoodies hide your shape. A fitted top with leggings or jeans works best.' },
  { title: 'Step back', detail: 'Stand where your head and feet both fit in the frame, arms held slightly out from your sides.' },
  { title: 'Turn once, slowly', detail: 'Turn to your left until you face the phone again. It takes about 20 seconds and finishes on its own.' },
];

/** Camera procedure, reachable before the camera opens. PassportRoom renders the actions. */
export default function CameraGuide() {
  return (
    <div className={s.guide}>
      <h1>How the scan works</h1>
      <p>One slow turn. The phone tells you what to fix as you go.</p>
      <ol className={s.steps}>
        {STEPS.map(step => <li key={step.title}><b>{step.title}</b><span>{step.detail}</span></li>)}
      </ol>
      <p className={s.note}>The video is processed on this phone and never uploaded.</p>
    </div>
  );
}
