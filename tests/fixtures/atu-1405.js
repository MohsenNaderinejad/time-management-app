// Allameh Tabataba'i University, academic year 1405-1406 (PROMPTv3 8.8), from the university's public calendar.
// Dates are Gregorian; the Jalali originals are in the comments.
(function () {
  'use strict';
  TB.fixtures = TB.fixtures || {};
  TB.fixtures.atu1405 = {
    year: { label: '1405-1406', start_date: '2026-09-12', end_date: '2027-07-07' },
    terms: [
      { name: 'Semester 1', start_date: '2026-09-12', end_date: '2027-01-30',
        instr_start: '2026-09-19', instr_end: '2027-01-05', // 1405-06-28 .. 1405-10-15
        periods: [
          { kind: 'registration', start_date: '2026-09-12', end_date: '2026-09-16' }, // 1405-06-21..25
          { kind: 'add_drop', start_date: '2026-10-03', end_date: '2026-10-07' },     // 1405-07-11..15
          { kind: 'withdrawal', title: 'Emergency withdrawal', start_date: '2027-01-05', end_date: '2027-01-05' }, // 1405-10-15, also the last class
          { kind: 'finals', start_date: '2027-01-16', end_date: '2027-01-30', suppresses_classes: 1 }, // 1405-10-26..11-10
        ] },
      { name: 'Semester 2', start_date: '2027-02-06', end_date: '2027-07-07',
        instr_start: '2027-02-13', instr_end: '2027-06-16', // 1405-11-24 .. 1406-03-26
        periods: [
          { kind: 'registration', start_date: '2027-02-06', end_date: '2027-02-10' }, // 1405-11-17..21
          { kind: 'add_drop', start_date: '2027-02-27', end_date: '2027-03-04' },     // 1405-12-08..13
          // Assumption: ATU's page does not list the Nowruz break; 1405-12-29 .. 1406-01-13 is the usual closure.
          { kind: 'break', title: 'Nowruz break', start_date: '2027-03-20', end_date: '2027-04-02', suppresses_classes: 1 },
          { kind: 'withdrawal', title: 'Emergency withdrawal', start_date: '2027-06-16', end_date: '2027-06-16' }, // 1406-03-26
          { kind: 'finals', start_date: '2027-06-26', end_date: '2027-07-07', suppresses_classes: 1 }, // 1406-04-05..16
        ] },
    ],
  };
})();
