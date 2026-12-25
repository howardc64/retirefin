'use strict';
// ═══════════════════════════════════════════════════════════════
// COMPUTE / DATES — a person's age at 12/31 of this year, and which person is "P0"
// (the older of the two, used to anchor every chart's X axis).
// ═══════════════════════════════════════════════════════════════
// Ages are tax-year ages: the age reached by 12/31. Projection row k is calendar year THIS_YEAR + k, so currentAge + k is the age on 12/31 of that year,
// and every age test (RMD, claim, care, passing, start / end ages …) gives the same answer whatever month the plan is run in.
function currentAge(person) {
  return THIS_YEAR - person.birthYear;
}
// Index of the older of two people (ages tie within a birth year, so the birth month decides).
function olderOfTwo(people) {
  const born = p => p.birthYear * 12 + (p.birthMonth || 1);
  return born(people[0]) <= born(people[1]) ? 0 : 1;
}
function olderPersonIndex() {
  if (state.filingStatus !== 'married') return 0;
  return olderOfTwo(state.people);
}
