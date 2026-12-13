// tools/pages.ts fills these from the same films and seat pairs as the local box office.
declare const schedule: {
  pairs: string[];
  shows: { mood: string; title: string; date: string; screen: string; time: string; total: string; chunks: string[] }[];
};
export default schedule;
