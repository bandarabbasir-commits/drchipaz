/**
 * Pure Jalali (Shamsi / Iranian) Calendar & Asia/Tehran Time Utilities.
 * Implements the standard astronomical/Borkowski Jalaali conversion algorithm
 * with exact leap-year support, Persian digits formatting, and Iranian input validators.
 */

export interface JalaliDate {
  jy: number;
  jm: number; // 1..12
  jd: number; // 1..31
}

export interface GregorianDate {
  gy: number;
  gm: number; // 1..12
  gd: number; // 1..31
}

export const JALALI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

/** Index 0 = Saturday (شنبه) ... Index 6 = Friday (جمعه) */
export const PERSIAN_WEEKDAYS = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
] as const;

export const PERSIAN_WEEKDAYS_SHORT = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'] as const;

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097,
  2192, 2262, 2324, 2394, 2456, 3178,
];

function div(a: number, b: number): number {
  return ~~(a / b);
}

function mod(a: number, b: number): number {
  return a - ~~(a / b) * b;
}

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jm = 0;
  let jump = 0;

  if (jy < jp || jy >= BREAKS[bl - 1]) {
    throw new Error(`Invalid Jalali year: ${jy}`);
  }

  for (let i = 1; i < bl; i += 1) {
    jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) {
    leap = 4;
  }

  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): GregorianDate {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): JalaliDate {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;

  if (k >= 0) {
    if (k <= 185) {
      const jm = 1 + div(k, 31);
      const jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  const jm = 7 + div(k, 30);
  const jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

export function toJalali(gy: number, gm: number, gd: number): JalaliDate {
  return d2j(g2d(gy, gm, gd));
}

export function toGregorian(jy: number, jm: number, jd: number): GregorianDate {
  return d2g(j2d(jy, jm, jd));
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatIsoDate(g: GregorianDate): string {
  return `${g.gy}-${pad2(g.gm)}-${pad2(g.gd)}`;
}

export function parseIsoDate(iso: string): GregorianDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) {
    throw new Error(`Invalid ISO date format: ${iso}`);
  }
  return {
    gy: Number(match[1]),
    gm: Number(match[2]),
    gd: Number(match[3]),
  };
}

export function isoToJalali(iso: string): JalaliDate {
  const { gy, gm, gd } = parseIsoDate(iso);
  return toJalali(gy, gm, gd);
}

export function jalaliToIso(jy: number, jm: number, jd: number): string {
  return formatIsoDate(toGregorian(jy, jm, jd));
}

/** Returns 0 for Saturday (شنبه), 1 for Sunday, ..., 6 for Friday (جمعه) */
export function getPersianDayOfWeek(isoDate: string): number {
  const { gy, gm, gd } = parseIsoDate(isoDate);
  const utcDay = new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay(); // 0=Sun..6=Sat
  return (utcDay + 1) % 7;
}

export function getTehranNow(date: Date = new Date()): {
  isoDate: string;
  timeHHMM: string;
  jalali: JalaliDate;
  dayOfWeek: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  const isoDate = `${map.year}-${map.month}-${map.day}`;
  const timeHHMM = `${hour}:${map.minute}`;
  return {
    isoDate,
    timeHHMM,
    jalali: isoToJalali(isoDate),
    dayOfWeek: getPersianDayOfWeek(isoDate),
  };
}

export function addDaysIso(isoDate: string, days: number): string {
  const { gy, gm, gd } = parseIsoDate(isoDate);
  const dt = new Date(Date.UTC(gy, gm - 1, gd + days));
  return formatIsoDate({
    gy: dt.getUTCFullYear(),
    gm: dt.getUTCMonth() + 1,
    gd: dt.getUTCDate(),
  });
}

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

export function toEnglishDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

export function formatJalaliFull(isoDate: string): string {
  const j = isoToJalali(isoDate);
  const wd = PERSIAN_WEEKDAYS[getPersianDayOfWeek(isoDate)];
  return `${wd} ${toPersianDigits(j.jd)} ${JALALI_MONTH_NAMES[j.jm - 1]} ${toPersianDigits(j.jy)}`;
}

export function formatJalaliShort(isoDate: string): string {
  const j = isoToJalali(isoDate);
  return `${toPersianDigits(j.jy)}/${toPersianDigits(pad2(j.jm))}/${toPersianDigits(pad2(j.jd))}`;
}

export function formatToman(amount: number): string {
  if (amount <= 0) return 'رایگان';
  return `${toPersianDigits(amount.toLocaleString('en-US'))} تومان`;
}

export function normalizeIranMobile(raw: string): string | null {
  const cleaned = toEnglishDigits(raw).replace(/[\s\-()]/g, '');
  let normalized = cleaned;
  if (normalized.startsWith('+98')) {
    normalized = `0${normalized.slice(3)}`;
  } else if (normalized.startsWith('0098')) {
    normalized = `0${normalized.slice(4)}`;
  } else if (normalized.startsWith('98') && normalized.length === 12) {
    normalized = `0${normalized.slice(2)}`;
  }
  if (!/^09\d{9}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function timeToMinutes(hhmm: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) throw new Error(`Invalid time format: ${hhmm}`);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error(`Time out of range: ${hhmm}`);
  }
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export interface SlotWindow {
  startTime: string;
  endTime: string;
}

export function generateSlotWindows(params: {
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  breakStart?: string | null;
  breakEnd?: string | null;
}): SlotWindow[] {
  const start = timeToMinutes(params.startTime);
  const end = timeToMinutes(params.endTime);
  const step = params.slotDurationMinutes;
  if (step < 5 || step > 240 || end <= start) return [];

  const bStart = params.breakStart ? timeToMinutes(params.breakStart) : null;
  const bEnd = params.breakEnd ? timeToMinutes(params.breakEnd) : null;

  const result: SlotWindow[] = [];
  for (let cur = start; cur + step <= end; cur += step) {
    const slotEnd = cur + step;
    if (bStart !== null && bEnd !== null && bEnd > bStart) {
      const overlapsBreak = cur < bEnd && slotEnd > bStart;
      if (overlapsBreak) {
        continue;
      }
    }
    result.push({
      startTime: minutesToTime(cur),
      endTime: minutesToTime(slotEnd),
    });
  }
  return result;
}
