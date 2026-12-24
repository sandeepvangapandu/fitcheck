import FitReport from './fit-report';
import { EXAMPLE_FIT } from './fit-report-rows';


/**
 * "See an example result" screen. Entirely static and fictional -- there is intentionally no
 * save, upload or submit action anywhere on this screen. PassportRoom renders the Back action.
 */
export default function ExampleResult() {
  return (
    <>
      <h1>An example result</h1>
      <p>This is what a finished scan looks like. The body below is made up — it is not a real person, it is not saved, and it never leaves this screen.</p>
      <FitReport heightCm={EXAMPLE_FIT.heightCm} example />
    </>
  );
}
