import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysIso,
  formatJalaliShort,
  generateSlotWindows,
  getPersianDayOfWeek,
  isJalaliLeapYear,
  isoToJalali,
  jalaliMonthLength,
  jalaliToIso,
  normalizeIranMobile,
  toEnglishDigits,
  toPersianDigits,
} from './jalali';

test('Jalali <-> Gregorian conversion handles Nowruz and leap years accurately', () => {
  // 1403 is a Jalali leap year (Esfand has 30 days: 1403/12/30 = 2025-03-20)
  assert.equal(isJalaliLeapYear(1403), true);
  assert.equal(jalaliMonthLength(1403, 12), 30);
  assert.equal(jalaliToIso(1403, 12, 30), '2025-03-20');
  assert.deepEqual(isoToJalali('2025-03-20'), { jy: 1403, jm: 12, jd: 30 });

  // 1404 is not a leap year (Esfand has 29 days, 1404/01/01 = 2025-03-21)
  assert.equal(isJalaliLeapYear(1404), false);
  assert.equal(jalaliMonthLength(1404, 12), 29);
  assert.equal(jalaliToIso(1404, 1, 1), '2025-03-21');
  assert.deepEqual(isoToJalali('2025-03-21'), { jy: 1404, jm: 1, jd: 1 });
});

test('Month boundaries and day-of-week mapping (Saturday=0 .. Friday=6)', () => {
  // 2025-03-21 is Friday -> Persian day of week 6
  assert.equal(getPersianDayOfWeek('2025-03-21'), 6);
  // 2025-03-22 is Saturday -> Persian day of week 0
  assert.equal(getPersianDayOfWeek('2025-03-22'), 0);
  assert.equal(addDaysIso('2025-03-21', 1), '2025-03-22');
  assert.equal(formatJalaliShort('2025-03-21'), '۱۴۰۴/۰۱/۰۱');
});

test('Iranian mobile normalization supports Persian digits and +98 prefix', () => {
  assert.equal(normalizeIranMobile('۰۹۱۲۳۴۵۶۷۸۹'), '09123456789');
  assert.equal(normalizeIranMobile('+98 912-345-6789'), '09123456789');
  assert.equal(normalizeIranMobile('00989351112233'), '09351112233');
  assert.equal(normalizeIranMobile('02188887777'), null);
  assert.equal(normalizeIranMobile('0912345'), null);
  assert.equal(toPersianDigits('1405'), '۱۴۰۵');
  assert.equal(toEnglishDigits('۰۹۱۲'), '0912');
});

test('Slot window generator respects break intervals without overlap', () => {
  const slots = generateSlotWindows({
    startTime: '15:00',
    endTime: '17:00',
    slotDurationMinutes: 30,
    breakStart: '16:00',
    breakEnd: '16:30',
  });
  assert.deepEqual(slots, [
    { startTime: '15:00', endTime: '15:30' },
    { startTime: '15:30', endTime: '16:00' },
    { startTime: '16:30', endTime: '17:00' },
  ]);
});
