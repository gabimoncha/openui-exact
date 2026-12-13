// The build serializes the bridge output beside the staged app.ts.
import type { schedule as prepare } from './prepare';

declare const schedule: ReturnType<typeof prepare>;
export default schedule;
