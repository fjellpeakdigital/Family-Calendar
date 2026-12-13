import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChurchill, isFreeSkate, sanitizeLlm, expand, localToUtc, toIcs, parseRange, parseDoverPdfText, parseRecdesk, parseExeterSheet, selectPublicFromInstances } from './lib.mjs';

const CAL = ['December 2026', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
  '29', '30', '1',
  'STICK & PUCK - ALL AGES', 'Tuesday, 12:00pm EST', '-', '1:15pm EST', 'Tag(s):',
  'PUBLIC SKATING', 'Tuesday, 2:00pm EST', '-', '3:15pm EST', 'Tag(s):',
  '2', 'FUN SKATE - FAMILY', 'Wednesday, 5:45pm EST', '-', '6:45pm EST',
  '31'].join('\n');

test('churchill: padding days roll into previous month, titles kept', () => {
  const s = parseChurchill(CAL);
  assert.deepEqual(s.map((x) => [x.date, x.start, x.end, x.title]), [
    ['2026-12-01', '12:00', '13:15', 'STICK & PUCK - ALL AGES'],
    ['2026-12-01', '14:00', '15:15', 'PUBLIC SKATING'],
    ['2026-12-02', '17:45', '18:45', 'FUN SKATE - FAMILY'],
  ]);
});

test('isFreeSkate keeps public/fun skates, drops stick & puck and hockey', () => {
  assert.ok(isFreeSkate('PUBLIC SKATING'));
  assert.ok(isFreeSkate('FUN SKATE - TEEN'));
  assert.ok(!isFreeSkate('STICK & PUCK - ALL AGES'));
  assert.ok(!isFreeSkate('POND HOCKEY, ALL AGES'));
});

test('localToUtc handles EST and EDT', () => {
  assert.equal(localToUtc('2026-12-01', '14:00').toISOString(), '2026-12-01T19:00:00.000Z');
  assert.equal(localToUtc('2026-07-01', '14:00').toISOString(), '2026-07-01T18:00:00.000Z');
});

test('sanitizeLlm drops malformed rows', () => {
  const r = sanitizeLlm({ weekly: [{ days: ['MO', 'XX'], start: '11:30', end: '13:00' }, { days: ['TU'], start: '1pm', end: '2pm' }], dated: [{ date: 'soon', start: '10:00', end: '11:00' }], closed: ['2026-12-25', 'x'] });
  assert.equal(r.weekly.length, 1);
  assert.deepEqual(r.weekly[0].days, ['MO']);
  assert.equal(r.dated.length, 0);
  assert.deepEqual(r.closed, ['2026-12-25']);
});

test('expand: weekly rule respects from/until and closed dates', () => {
  const llm = sanitizeLlm({ weekly: [{ days: ['MO', 'SA'], start: '11:30', end: '13:00', from: '2026-12-14', until: '2026-12-26' }], closed: ['2026-12-19'] });
  const s = expand(llm, '2026-12-13', 28);
  assert.deepEqual(s.map((x) => x.date), ['2026-12-14', '2026-12-21', '2026-12-26']);
});

test('ics output has CRLF, valid events, escaped text', () => {
  const ics = toIcs([{ id: 'x', name: 'A, B Rink', town: 'Dover, NH', url: 'https://e.com', lastChecked: 'now', sessions: [{ date: '2026-12-14', start: '11:30', end: '13:00', title: 'Public skate', price: '$7' }] }], new Date('2026-12-13T00:00:00Z'));
  assert.ok(ics.includes('DTSTART:20261214T163000Z'));
  assert.ok(ics.includes('SUMMARY:Public skate - A\\, B Rink'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('parseRange infers start am/pm from the end', () => {
  assert.deepEqual(parseRange('10-11:50am'), { start: '10:00', end: '11:50' });
  assert.deepEqual(parseRange('12-1:50pm'), { start: '12:00', end: '13:50' });
  assert.deepEqual(parseRange('2-3:20pm'), { start: '14:00', end: '15:20' });
  assert.deepEqual(parseRange('11-1pm'), { start: '11:00', end: '13:00' });
  assert.equal(parseRange('Rec Public Skate'), null);
});

test('dover pdf: day columns, NO sessions, partial first week', () => {
  const txt = [
    'December 2026 DOVER ARENA PUBLIC SKATE SCHEDULE',
    '         Sun                        Mon                       Tue',
    'Public Skate Fees                                     1                        2',
    'Res Adult (18-61)  $9.00                              Instructional PS         Rec Public Skate',
    '                                                      10-11:50am               12-1:50pm',
    ' 6                         7                          8',
    ' Rec Public Skate          NO Rec Public Skate        Instructional PS',
    ' 2-3:20pm                                             10-11:50am',
  ].join('\n');
  assert.deepEqual(parseDoverPdfText(txt).map((s) => `${s.date} ${s.start}-${s.end} ${s.title}`), [
    '2026-12-01 10:00-11:50 Instructional public skate',
    '2026-12-02 12:00-13:50 Public skate',
    '2026-12-06 14:00-15:20 Public skate',
    '2026-12-08 10:00-11:50 Instructional public skate',
  ]);
});

test('recdesk: keeps only public skate, local wall-clock times', () => {
  const j = { Events: [
    { EventName: 'Public Skate', AllDay: false, StartTimeISO8601: '2026-12-15T09:30:00Z', EndTimeISO8601: '2026-12-15T11:30:00Z' },
    { EventName: '** RESERVED **', AllDay: false, StartTimeISO8601: '2026-12-15T12:00:00Z', EndTimeISO8601: '2026-12-15T13:00:00Z' },
  ] };
  assert.deepEqual(parseRecdesk(j), [{ date: '2026-12-15', start: '09:30', end: '11:30', title: 'Public Skate' }]);
});

test('exeter sheet: picks public/santa skates, skips private/coach, infers year rollover, dedupes rinks', () => {
  const csv = [
    ',,28th December 2026 - 10th January 2027,,,,,,',
    ',,Start Date,Space,Event Name,Time,Maintenance?,Sport,Notes',
    ',,"Thu, Dec 31",Rink 1,Public Skate 11:00a,11:00 AM - 12:20 PM,,,',
    ',,"Thu, Dec 31",Rink 2,Public Skate 11:00a,11:00 AM - 12:20 PM,,,',
    ',,"Fri, Jan 1",Rink 2,New Years Public Skate 1:10p,1:10 PM - 2:30 PM,,,',
    ',,"Fri, Jan 1",Rink 2,Private Coaches Skate,5:00 AM - 6:00 AM,,,',
  ].join('\n');
  const r = parseExeterSheet(csv);
  assert.equal(r.days, 14);
  assert.deepEqual(r.sessions.map((s) => `${s.date} ${s.start} ${s.title}`), ['2026-12-31 11:00 Public Skate', '2027-01-01 13:10 New Years Public Skate']);
});

test('ics selection drops games/stick, honors all-day closed, requires same-day times', () => {
  const d = (s) => new Date(s);
  const out = selectPublicFromInstances([
    { summary: 'PUBLIC SKATING', start: d('2026-12-19T19:00:00Z'), end: d('2026-12-19T20:50:00Z'), allDay: false },
    { summary: 'PUBLIC SKATING', start: d('2026-12-25T19:00:00Z'), end: d('2026-12-25T20:50:00Z'), allDay: false },
    { summary: 'CLOSED CHRISTMAS DAY', start: d('2026-12-25T05:00:00Z'), end: d('2026-12-26T05:00:00Z'), allDay: true },
    { summary: 'PHS VS BEVERLY', start: d('2026-12-19T21:00:00Z'), end: d('2026-12-19T22:50:00Z'), allDay: false },
  ]);
  assert.deepEqual(out, [{ date: '2026-12-19', start: '14:00', end: '15:50', title: 'PUBLIC SKATING' }]);
});
