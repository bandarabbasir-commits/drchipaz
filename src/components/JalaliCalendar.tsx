import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  getPersianDayOfWeek,
  getTehranNow,
  isoToJalali,
  JALALI_MONTH_NAMES,
  jalaliMonthLength,
  jalaliToIso,
  PERSIAN_WEEKDAYS_SHORT,
  toPersianDigits,
} from '../shared/jalali';

interface DaySummary {
  freeCount: number;
  totalCount: number;
}

interface JalaliCalendarProps {
  selectedIso: string | null;
  onSelectDate: (isoDate: string) => void;
  availabilityMap: Record<string, DaySummary>;
  allowAnyDay?: boolean;
  compact?: boolean;
}

export function JalaliCalendar({
  selectedIso,
  onSelectDate,
  availabilityMap,
  allowAnyDay = false,
  compact = false,
}: JalaliCalendarProps) {
  const tehranToday = useMemo(() => getTehranNow(), []);
  const initialJalali = useMemo(
    () => (selectedIso ? isoToJalali(selectedIso) : tehranToday.jalali),
    [selectedIso, tehranToday.jalali]
  );

  const [viewYear, setViewYear] = useState(initialJalali.jy);
  const [viewMonth, setViewMonth] = useState(initialJalali.jm);

  const monthDays = useMemo(() => {
    const daysInMonth = jalaliMonthLength(viewYear, viewMonth);
    const firstIso = jalaliToIso(viewYear, viewMonth, 1);
    const leadingBlanks = getPersianDayOfWeek(firstIso); // 0=Saturday..6=Friday

    const cells: Array<{
      jd: number;
      iso: string;
      isPast: boolean;
      isToday: boolean;
      freeCount: number;
      totalCount: number;
    } | null> = [];

    for (let i = 0; i < leadingBlanks; i += 1) {
      cells.push(null);
    }
    for (let jd = 1; jd <= daysInMonth; jd += 1) {
      const iso = jalaliToIso(viewYear, viewMonth, jd);
      const summary = availabilityMap[iso];
      cells.push({
        jd,
        iso,
        isPast: iso < tehranToday.isoDate,
        isToday: iso === tehranToday.isoDate,
        freeCount: summary?.freeCount ?? 0,
        totalCount: summary?.totalCount ?? 0,
      });
    }
    return cells;
  }, [viewYear, viewMonth, availabilityMap, tehranToday.isoDate]);

  const goPrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 sm:p-5">
      <div className="flex items-center justify-between mb-4">
        <button
          type="button"
          onClick={goPrevMonth}
          aria-label="ماه قبل"
          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-[#E8E4DE] text-[#535955] hover:text-[#292D2B] hover:bg-[#F4EFE7] transition-colors cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        <div className="text-center">
          <h3 className="text-base font-bold text-[#292D2B] tabular-nums">
            {JALALI_MONTH_NAMES[viewMonth - 1]} {toPersianDigits(viewYear)}
          </h3>
          <p className="text-xs text-[#737873] mt-0.5">تقویم رسمی شمسی · وقت تهران</p>
        </div>

        <button
          type="button"
          onClick={goNextMonth}
          aria-label="ماه بعد"
          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-[#E8E4DE] text-[#535955] hover:text-[#292D2B] hover:bg-[#F4EFE7] transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 mb-2 text-center">
        {PERSIAN_WEEKDAYS_SHORT.map((day, idx) => (
          <div
            key={day}
            className={`text-xs font-medium py-1.5 ${idx === 6 ? 'text-[#8C4E5B]' : 'text-[#737873]'}`}
          >
            {day}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {monthDays.map((cell, index) => {
          if (!cell) {
            return <div key={`empty-${index}`} className={compact ? 'h-11' : 'h-12 sm:h-14'} />;
          }

          const isSelected = selectedIso === cell.iso;
          const hasFree = cell.freeCount > 0;
          const isSelectable = allowAnyDay ? true : !cell.isPast && hasFree;

          return (
            <button
              key={cell.iso}
              type="button"
              disabled={!isSelectable}
              onClick={() => onSelectDate(cell.iso)}
              aria-label={`${toPersianDigits(cell.jd)} ${JALALI_MONTH_NAMES[viewMonth - 1]} ${toPersianDigits(viewYear)} - ${
                hasFree ? `${toPersianDigits(cell.freeCount)} ظرفیت آزاد` : 'بدون ظرفیت آزاد'
              }`}
              className={`relative flex flex-col items-center justify-center rounded-xl transition-all tabular-nums ${
                compact ? 'h-11 text-sm' : 'h-12 sm:h-14 text-sm'
              } ${
                isSelected
                  ? 'bg-[#557568] text-white font-bold shadow-sm'
                  : isSelectable
                    ? hasFree
                      ? 'bg-[#F1F5F3] text-[#292D2B] border border-[#557568]/30 hover:border-[#557568] font-semibold cursor-pointer'
                      : 'bg-white text-[#292D2B] border border-[#E8E4DE] hover:bg-[#F4EFE7] cursor-pointer'
                    : 'bg-transparent text-[#A8A39B] cursor-not-allowed'
              }`}
            >
              <span>{toPersianDigits(cell.jd)}</span>
              {!compact && hasFree && (
                <span
                  className={`text-[10px] leading-none mt-1 ${
                    isSelected ? 'text-white/90' : 'text-[#456256]'
                  }`}
                >
                  {toPersianDigits(cell.freeCount)} آزاد
                </span>
              )}
              {compact && hasFree && (
                <span
                  className={`w-1.5 h-1.5 rounded-full mt-0.5 ${isSelected ? 'bg-white' : 'bg-[#557568]'}`}
                  aria-hidden="true"
                />
              )}
              {cell.isToday && !isSelected && <span className="sr-only">امروز</span>}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 mt-4 border-t border-[#E8E4DE] text-xs text-[#737873]">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-[#F1F5F3] border border-[#557568]/40 inline-block" />
            دارای ظرفیت آزاد
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-[#557568] inline-block" />
            تاریخ انتخاب‌شده
          </span>
        </div>
        <span>فقط ساعت‌های تأیید و منتشرشده نمایش داده می‌شوند</span>
      </div>
    </div>
  );
}
