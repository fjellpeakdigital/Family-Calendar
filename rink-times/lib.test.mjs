import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChurchill, isFreeSkate, sanitizeLlm, expand, localToUtc, toIcs } from './lib.mjs';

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
