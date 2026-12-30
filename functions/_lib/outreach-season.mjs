// The one season setting for outreach in this repo: every date the sender enforces comes from here.
// Owner, 30 Dec 2026: spring 2027, sending until 15 May 2027, for jobs dated 15 Mar to 30 Jun 2027,
// stopping at 4 paid business jobs. Boss OS keeps its own copy of the same values
// (src/shared/boss/pnp/outreach.mjs, SEASON): change both together.
export const SEASON = Object.freeze({
  name: 'spring 2027',
  sendsFrom: '2026-12-30', // a first email before this day belongs to an earlier season
  lastSendDay: '2027-05-15',
  jobsFrom: '2027-03-15',
  jobsTo: '2027-06-30',
  goal: 4,
});
