// Scheduled cleanup of letters that were never sent; see server/sweep.ts and the crons entry in vercel.json.
import { sweep } from '../server/vercel.js';

export default sweep;
