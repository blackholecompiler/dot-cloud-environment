// Release settings only. Tokens, destination and publishing mode stay outside CI.
export function releaseSchedule(setting, now=Date.now()) {
  if (setting==='on') return {triggers:{crons:['0,30 * * * *','*/5 6-20 * * *']}};
  if (setting && setting!=='off') throw Error('Invalid timer setting');
  if (setting==='off') return {triggers:{crons:[]}};
  // Preserve old, time-bounded windows only for an unconfigured trial release.
  const start='2026-12-29T20:00:00Z';
  if (now>=Date.parse(start)-3600000 && now<Date.parse(start)+86400000)
    return {triggers:{crons:['0,30 20-23 29 12 *','0,30 0-19 30 12 *']},vars:{CURIO_TRIAL_UTC:start}};
  if (now>=Date.parse('2027-01-01T00:00:00Z') && now<Date.parse('2027-01-01T19:00:00Z'))
    return {triggers:{crons:['*/5 6-18 1 1 *']}};
  return {triggers:{crons:[]}};
}
