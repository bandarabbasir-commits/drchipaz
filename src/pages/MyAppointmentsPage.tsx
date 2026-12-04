import {
  CalendarClock,
  CheckCircle2,
  Clock,
  MapPin,
  MessageCircle,
  MessageSquare,
  Printer,
  Search,
  Unlink,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import {
  formatJalaliFull,
  formatToman,
  normalizeIranMobile,
  toPersianDigits,
} from '../shared/jalali';
import type { AppointmentRecord, AvailabilityDay, ConsultationRecord } from '../shared/types';
import { CONSULTATION_STATUS_META } from './OnlineConsultationPage';

interface MyAppointmentsPageProps {
  initialQuery?: string;
  availability: AvailabilityDay[];
  onRefreshAvailability: () => Promise<void>;
  onStartBooking: () => void;
  onOpenConsultation: (trackingCode?: string) => void;
}

const STATUS_LABELS: Record<AppointmentRecord['status'], { label: string; color: string }> = {
  confirmed: { label: 'ثبت و تأییدشده', color: 'text-[#2F6B52]' },
  pending_payment: { label: 'در انتظار پرداخت', color: 'text-[#9A6A1E]' },
  cancelled: { label: 'لغوشده', color: 'text-[#B85252]' },
  rescheduled: { label: 'جابه‌جاشده', color: 'text-[#456256]' },
  completed: { label: 'انجام‌شده', color: 'text-[#535955]' },
  no_show: { label: 'عدم حضور', color: 'text-[#B85252]' },
};

export function MyAppointmentsPage({
  initialQuery,
  availability,
  onRefreshAvailability,
  onStartBooking,
  onOpenConsultation,
}: MyAppointmentsPageProps) {
  const [queryInput, setQueryInput] = useState(initialQuery || '');
  const [activeTab, setActiveTab] = useState<'upcoming' | 'past' | 'consultations'>('upcoming');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [upcoming, setUpcoming] = useState<AppointmentRecord[]>([]);
  const [past, setPast] = useState<AppointmentRecord[]>([]);
  const [consultations, setConsultations] = useState<ConsultationRecord[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<AppointmentRecord | null>(null);

  // Cancel & Reschedule inline states
  const [cancelTarget, setCancelTarget] = useState<AppointmentRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [rescheduleTarget, setRescheduleTarget] = useState<AppointmentRecord | null>(null);
  const [newSlotId, setNewSlotId] = useState<number | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const performLookup = async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      setError('لطفاً شماره همراه یا کد پیگیری درخواست (NV-... یا CS-...) را وارد کنید.');
      return;
    }

    // If user entered a Consultation code directly (CS-...), redirect smoothly to the confidential consultation tracker
    if (/^CS-/i.test(trimmed)) {
      onOpenConsultation(trimmed.toUpperCase());
      return;
    }

    setLoading(true);
    setError(null);
    setFeedback(null);
    try {
      const normMobile = normalizeIranMobile(trimmed);
      if (normMobile) {
        const [apptData, consultData] = await Promise.all([
          api.getMyAppointments({ mobile: normMobile }),
          api.listConsultationsByMobile(normMobile).catch(() => ({ consultations: [] })),
        ]);
        setUpcoming(apptData.upcoming);
        setPast(apptData.past);
        setConsultations(consultData.consultations);
        setHasSearched(true);
        if (apptData.upcoming.length > 0) setActiveTab('upcoming');
        else if (consultData.consultations.length > 0) setActiveTab('consultations');
        else setActiveTab('past');
      } else {
        const apptData = await api.getMyAppointments({ code: trimmed });
        setUpcoming(apptData.upcoming);
        setPast(apptData.past);
        setConsultations([]);
        setHasSearched(true);
        setActiveTab(apptData.upcoming.length === 0 && apptData.past.length > 0 ? 'past' : 'upcoming');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در جست‌وجوی درخواست‌ها.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery) {
      setQueryInput(initialQuery);
      performLookup(initialQuery);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const handleCancelSubmit = async () => {
    if (!cancelTarget) return;
    setActionBusy(true);
    setError(null);
    try {
      await api.cancelAppointment(cancelTarget.trackingCode, {
        mobile: cancelTarget.patientMobile,
        reason: cancelReason || 'لغو توسط مراجعه‌کننده از بخش پیگیری درخواست',
      });
      setCancelTarget(null);
      setCancelReason('');
      setFeedback('نوبت مورد نظر با موفقیت لغو و ظرفیت آن آزاد شد.');
      await onRefreshAvailability();
      await performLookup(queryInput);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در لغو نوبت.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRescheduleSubmit = async () => {
    if (!rescheduleTarget || !newSlotId) return;
    setActionBusy(true);
    setError(null);
    try {
      await api.rescheduleAppointment(rescheduleTarget.trackingCode, {
        newSlotId,
        mobile: rescheduleTarget.patientMobile,
      });
      setRescheduleTarget(null);
      setNewSlotId(null);
      setFeedback('زمان نوبت شما با موفقیت تغییر یافت.');
      await onRefreshAvailability();
      await performLookup(queryInput);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در تغییر زمان نوبت.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUnlinkBale = async (mobile: string) => {
    setActionBusy(true);
    try {
      await api.unlinkBaleAccount(mobile);
      setFeedback('اتصال حساب بله قطع شد. نوبت‌های ثبت‌شده شما بدون تغییر باقی ماندند.');
      await performLookup(queryInput);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در قطع اتصال بله.');
    } finally {
      setActionBusy(false);
    }
  };

  const activeList = activeTab === 'upcoming' ? upcoming : past;

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 pb-24 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <p className="text-xs font-medium text-[#557568] mb-1">پیگیری شفاف نوبت و مشاوره</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#292D2B]">پیگیری وضعیت درخواست</h1>
          <p className="text-sm text-[#535955] mt-1">
            مشاهده وضعیت نوبت‌های حضوری، چاپ رسید، لغو یا تغییر ساعت و پیگیری مشاوره‌های آنلاین
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={onStartBooking}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            نوبت جدید
          </button>
          <button
            type="button"
            onClick={() => onOpenConsultation()}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-[#D4E0DA] bg-white hover:bg-[#F1F5F3] text-[#292D2B] text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
          >
            مشاوره آنلاین
          </button>
        </div>
      </div>

      {/* Lookup Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          performLookup(queryInput);
        }}
        className="bg-white border border-[#E8E4DE] rounded-2xl p-5 sm:p-6 no-print"
      >
        <label htmlFor="lookup-input" className="block text-sm font-bold text-[#292D2B] mb-2">
          جست‌وجو با شماره همراه یا کد پیگیری
        </label>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            id="lookup-input"
            type="text"
            dir="ltr"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="09120000101 یا NV-1405-1001 یا CS-1405-2001"
            className="flex-1 min-h-[46px] px-4 rounded-xl border border-[#D8D3CB] text-left text-sm text-[#292D2B] tabular-nums focus:border-[#557568] focus:ring-2 focus:ring-[#557568]/15"
          />
          <button
            type="submit"
            disabled={loading}
            className="min-h-[46px] px-6 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Search className="w-4 h-4" />
            {loading ? 'در حال جست‌وجو...' : 'مشاهده وضعیت'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-[#737873]">
          <span>نمونه برای بررسی سریع:</span>
          <button
            type="button"
            onClick={() => {
              setQueryInput('09120000101');
              performLookup('09120000101');
            }}
            className="text-[#456256] hover:underline font-mono-code cursor-pointer"
          >
            09120000101
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => {
              setQueryInput('NV-1405-1002');
              performLookup('NV-1405-1002');
            }}
            className="text-[#456256] hover:underline font-mono-code cursor-pointer"
          >
            NV-1405-1002
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onOpenConsultation('CS-1405-2001')}
            className="text-[#8C4E5B] hover:underline font-mono-code cursor-pointer"
          >
            CS-1405-2001
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 rounded-xl bg-[#FDF2F2] border border-[#EBCACA] text-sm text-[#B85252]">
          {error}
        </div>
      )}

      {feedback && (
        <div className="p-4 rounded-xl bg-[#EEF7F3] border border-[#BFE0D1] text-sm text-[#2F6B52] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {hasSearched && (
        <div className="space-y-5">
          {/* Tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F4EFE7] border border-[#E8E4DE] rounded-xl w-fit no-print">
            <button
              type="button"
              onClick={() => setActiveTab('upcoming')}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTab === 'upcoming'
                  ? 'bg-white text-[#292D2B] shadow-sm'
                  : 'text-[#535955] hover:text-[#292D2B]'
              }`}
            >
              نوبت‌های آینده ({toPersianDigits(upcoming.length)})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('consultations')}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTab === 'consultations'
                  ? 'bg-white text-[#292D2B] shadow-sm'
                  : 'text-[#535955] hover:text-[#292D2B]'
              }`}
            >
              مشاوره‌های آنلاین ({toPersianDigits(consultations.length)})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('past')}
              className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
                activeTab === 'past'
                  ? 'bg-white text-[#292D2B] shadow-sm'
                  : 'text-[#535955] hover:text-[#292D2B]'
              }`}
            >
              نوبت‌های گذشته ({toPersianDigits(past.length)})
            </button>
          </div>

          {/* CONSULTATIONS TAB */}
          {activeTab === 'consultations' ? (
            consultations.length === 0 ? (
              <div className="bg-white border border-[#E8E4DE] rounded-2xl p-10 text-center">
                <p className="text-sm font-bold text-[#292D2B] mb-1">
                  درخواست مشاوره آنلاینی برای این شماره ثبت نشده است.
                </p>
                <p className="text-xs text-[#737873] mb-5">
                  در صورت داشتن پرسش غیراورژانسی یا نیاز به ارسال آزمایش، می‌توانید مشاوره ثبت کنید.
                </p>
                <button
                  type="button"
                  onClick={() => onOpenConsultation()}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#557568] text-white text-xs font-semibold cursor-pointer"
                >
                  ثبت مشاوره آنلاین
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {consultations.map((cs) => {
                  const st = CONSULTATION_STATUS_META[cs.status];
                  return (
                    <article
                      key={cs.id}
                      className="bg-white border border-[#E8E4DE] rounded-2xl p-5 sm:p-6 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`px-2.5 py-0.5 rounded-lg border font-bold ${st.bg} ${st.text} ${st.border}`}
                            >
                              {st.label}
                            </span>
                            <span className="font-mono-code font-bold text-[#292D2B]">
                              {cs.trackingCode}
                            </span>
                            <span className="text-[#737873]">· {cs.patientName}</span>
                          </div>
                          <h3 className="text-base font-bold text-[#292D2B]">{cs.topic}</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenConsultation(cs.trackingCode)}
                          className="min-h-[40px] px-4 rounded-xl bg-[#F1F5F3] border border-[#D4E0DA] text-[#456256] hover:bg-[#557568] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 self-start sm:self-auto transition-colors cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          مشاهده پاسخ و گفت‌وگو
                        </button>
                      </div>
                      <p className="text-xs sm:text-sm text-[#535955] leading-6 line-clamp-2">
                        {cs.doctorReply ? `پاسخ پزشک: ${cs.doctorReply}` : cs.description}
                      </p>
                    </article>
                  );
                })}
              </div>
            )
          ) : activeList.length === 0 ? (
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-10 text-center">
              <p className="text-sm font-bold text-[#292D2B] mb-1">
                {activeTab === 'upcoming'
                  ? 'نوبت فعالی در آینده ثبت نشده است.'
                  : 'نوبتی در سوابق گذشته یافت نشد.'}
              </p>
              <p className="text-xs text-[#737873] mb-5">
                می‌توانید از تقویم شمسی مطب یک نوبت جدید دریافت کنید.
              </p>
              <button
                type="button"
                onClick={onStartBooking}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#557568] text-white text-xs font-semibold cursor-pointer"
              >
                دریافت نوبت جدید
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {activeList.map((appt) => {
                const st = STATUS_LABELS[appt.status];
                return (
                  <article
                    key={appt.id}
                    className="bg-white border border-[#E8E4DE] rounded-2xl p-5 sm:p-6 space-y-4 print-receipt"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E8E4DE]">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs mb-1">
                          <span className={`font-bold ${st.color}`}>{st.label}</span>
                          <span aria-hidden="true" className="text-[#D8D3CB]">
                            ·
                          </span>
                          <span className="font-mono-code font-bold text-[#292D2B]">
                            {appt.trackingCode}
                          </span>
                          <span aria-hidden="true" className="text-[#D8D3CB]">
                            ·
                          </span>
                          <span className="font-semibold text-[#292D2B]">{appt.patientName}</span>
                        </div>
                        <h3 className="text-base font-bold text-[#292D2B]">
                          {appt.serviceTitle} — {appt.doctorName}
                        </h3>
                      </div>

                      <div className="text-sm font-bold text-[#456256] tabular-nums">
                        {formatJalaliFull(appt.slotDate)} · ساعت {toPersianDigits(appt.startTime)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-[#535955]">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-[#557568]" />
                          {toPersianDigits(appt.startTime)} تا {toPersianDigits(appt.endTime)}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#557568]" />
                          {appt.clinicName}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-[#557568]" />
                          {appt.baleConnected ? 'متصل به بله' : 'بدون بله'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 no-print">
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="min-h-[38px] px-3 rounded-lg border border-[#E8E4DE] hover:bg-[#FAF7F2] text-[#292D2B] font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          چاپ
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedDetail(selectedDetail?.id === appt.id ? null : appt)
                          }
                          className="min-h-[38px] px-3.5 rounded-lg border border-[#E8E4DE] hover:bg-[#FAF7F2] text-[#292D2B] font-medium cursor-pointer"
                        >
                          {selectedDetail?.id === appt.id ? 'بستن جزئیات' : 'جزئیات کامل'}
                        </button>
                        {appt.canReschedule && (
                          <button
                            type="button"
                            onClick={() => {
                              setRescheduleTarget(appt);
                              setCancelTarget(null);
                              setNewSlotId(null);
                            }}
                            className="min-h-[38px] px-3.5 rounded-lg border border-[#D4E0DA] text-[#456256] hover:bg-[#F1F5F3] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            تغییر زمان
                          </button>
                        )}
                        {appt.canCancel && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelTarget(appt);
                              setRescheduleTarget(null);
                            }}
                            className="min-h-[38px] px-3.5 rounded-lg border border-[#EBCACA] text-[#B85252] hover:bg-[#FDF2F2] font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            لغو نوبت
                          </button>
                        )}
                      </div>
                    </div>

                    {selectedDetail?.id === appt.id && (
                      <div className="pt-4 border-t border-[#E8E4DE] grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-[#535955]">
                        <div className="space-y-1.5">
                          <p>
                            <strong className="text-[#292D2B]">مراجعه‌کننده:</strong> {appt.patientName} (
                            {toPersianDigits(appt.patientMobile)})
                          </p>
                          <p>
                            <strong className="text-[#292D2B]">تعرفه:</strong>{' '}
                            {appt.feeToman > 0 ? formatToman(appt.feeToman) : 'اعلام توسط مطب'}
                          </p>
                          <p>
                            <strong className="text-[#292D2B]">نشانی:</strong> {appt.clinicAddress}
                          </p>
                          {appt.cancelReason && (
                            <p className="text-[#B85252]">
                              <strong>دلیل لغو:</strong> {appt.cancelReason}
                            </p>
                          )}
                        </div>
                        <div className="space-y-2">
                          <p className="leading-6">{appt.visitInstructions}</p>
                          {appt.baleConnected && (
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => handleUnlinkBale(appt.patientMobile)}
                              className="inline-flex items-center gap-1.5 text-[#B85252] hover:underline font-medium no-print cursor-pointer"
                            >
                              <Unlink className="w-3.5 h-3.5" />
                              قطع اتصال حساب بله (بدون حذف نوبت‌ها)
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {cancelTarget?.id === appt.id && (
                      <div className="p-4 rounded-xl bg-[#FDF2F2] border border-[#EBCACA] space-y-3 no-print">
                        <p className="text-sm font-bold text-[#B85252]">
                          تأیید لغو نوبت {appt.trackingCode}
                        </p>
                        <input
                          type="text"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="دلیل لغو (اختیاری)"
                          className="w-full min-h-[42px] px-3 rounded-lg border border-[#EBCACA] bg-white text-xs text-[#292D2B]"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={handleCancelSubmit}
                            className="min-h-[40px] px-4 rounded-lg bg-[#B85252] text-white text-xs font-semibold cursor-pointer"
                          >
                            {actionBusy ? 'در حال لغو...' : 'تأیید لغو قطعی'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCancelTarget(null)}
                            className="min-h-[40px] px-4 rounded-lg bg-white border border-[#E8E4DE] text-xs font-medium cursor-pointer"
                          >
                            انصراف
                          </button>
                        </div>
                      </div>
                    )}

                    {rescheduleTarget?.id === appt.id && (
                      <div className="p-4 rounded-xl bg-[#F1F5F3] border border-[#D4E0DA] space-y-3 no-print">
                        <p className="text-sm font-bold text-[#292D2B]">
                          انتخاب ساعت آزاد جدید برای نوبت {appt.trackingCode}
                        </p>
                        <div className="max-h-48 overflow-y-auto space-y-3 pr-1">
                          {availability
                            .filter((d) => d.freeCount > 0)
                            .slice(0, 5)
                            .map((day) => (
                              <div key={day.date}>
                                <p className="text-xs font-semibold text-[#535955] mb-1.5">
                                  {formatJalaliFull(day.date)}
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {day.slots
                                    .filter((s) => s.bookingStatus === 'available')
                                    .map((s) => (
                                      <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => setNewSlotId(s.id)}
                                        className={`px-3 py-1.5 rounded-lg text-xs tabular-nums border cursor-pointer ${
                                          newSlotId === s.id
                                            ? 'bg-[#557568] border-[#557568] text-white font-bold'
                                            : 'bg-white border-[#E8E4DE] text-[#292D2B]'
                                        }`}
                                      >
                                        {toPersianDigits(s.startTime)}
                                      </button>
                                    ))}
                                </div>
                              </div>
                            ))}
                        </div>
                        <div className="flex items-center gap-2 pt-2">
                          <button
                            type="button"
                            disabled={!newSlotId || actionBusy}
                            onClick={handleRescheduleSubmit}
                            className="min-h-[40px] px-4 rounded-lg bg-[#557568] disabled:bg-[#C6CFCB] text-white text-xs font-semibold cursor-pointer"
                          >
                            {actionBusy ? 'در حال جابه‌جایی...' : 'تأیید تغییر زمان'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRescheduleTarget(null)}
                            className="min-h-[40px] px-4 rounded-lg bg-white border border-[#E8E4DE] text-xs font-medium cursor-pointer"
                          >
                            انصراف
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
