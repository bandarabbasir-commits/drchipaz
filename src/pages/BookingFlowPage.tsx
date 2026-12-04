import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  MapPin,
  MessageSquare,
  Printer,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { JalaliCalendar } from '../components/JalaliCalendar';
import { StatusView, type StatusScreenVariant } from '../components/StatusView';
import { api, ApiError } from '../lib/api';
import {
  formatJalaliFull,
  formatToman,
  normalizeIranMobile,
  toPersianDigits,
} from '../shared/jalali';
import type {
  AppointmentRecord,
  AvailabilityDay,
  DoctorProfile,
  PaymentMethod,
  PublicSlot,
} from '../shared/types';

type Step = 'schedule' | 'patient' | 'bale' | 'payment' | 'confirmed';

interface BookingFlowPageProps {
  doctor: DoctorProfile;
  availability: AvailabilityDay[];
  initialServiceId?: number;
  onRefreshAvailability: () => Promise<void>;
  onGoToMyAppointments: (trackingCode?: string) => void;
  onGoHome: () => void;
}

export function BookingFlowPage({
  doctor,
  availability,
  initialServiceId,
  onRefreshAvailability,
  onGoToMyAppointments,
  onGoHome,
}: BookingFlowPageProps) {
  const [step, setStep] = useState<Step>('schedule');
  const [selectedServiceId, setSelectedServiceId] = useState<number>(
    initialServiceId || doctor.services[0]?.id || 1
  );
  const firstAvailableDate = useMemo(
    () => availability.find((d) => d.freeCount > 0)?.date ?? availability[0]?.date ?? null,
    [availability]
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(firstAvailableDate);
  const [selectedSlot, setSelectedSlot] = useState<PublicSlot | null>(null);
  const [timeFilter, setTimeFilter] = useState<'all' | 'morning' | 'afternoon'>('all');

  // Server hold state
  const [holdToken, setHoldToken] = useState<string | null>(null);
  const [holdExpiresAt, setHoldExpiresAt] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  // Patient form state
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('in_person');
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Optional Bale link state
  const [baleChoice, setBaleChoice] = useState<'none' | 'connect'>('none');
  const [baleLinkData, setBaleLinkData] = useState<{
    oneTimeCode: string;
    expiresAt: string;
    botDeepLink: string;
    botUsername: string;
    mode: 'live' | 'sandbox';
  } | null>(null);
  const [baleConnected, setBaleConnected] = useState(false);
  const [baleConsent, setBaleConsent] = useState(true);
  const [baleBusy, setBaleBusy] = useState(false);
  const [baleError, setBaleError] = useState<string | null>(null);

  // Submission & payment state
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(
    () => `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );
  const [paymentSession, setPaymentSession] = useState<{
    authorityToken: string;
    amountToman: number;
    mode: 'live' | 'sandbox';
  } | null>(null);
  const [confirmedAppointment, setConfirmedAppointment] = useState<AppointmentRecord | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Status / error screen override
  const [statusError, setStatusError] = useState<{
    variant: StatusScreenVariant;
    message?: string;
  } | null>(null);

  useEffect(() => {
    if (!selectedDate && firstAvailableDate) {
      setSelectedDate(firstAvailableDate);
    }
  }, [firstAvailableDate, selectedDate]);

  useEffect(() => {
    if (!holdExpiresAt || step === 'confirmed') {
      setRemainingSeconds(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.floor((new Date(holdExpiresAt).getTime() - Date.now()) / 1000));
      setRemainingSeconds(diff);
      if (diff === 0 && (step === 'patient' || step === 'bale' || step === 'payment')) {
        setStatusError({ variant: 'session_expired' });
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [holdExpiresAt, step]);

  const selectedService = useMemo(
    () => doctor.services.find((s) => s.id === selectedServiceId) || doctor.services[0],
    [doctor.services, selectedServiceId]
  );

  const feeDisplay = (feeToman: number) =>
    feeToman > 0 ? formatToman(feeToman) : 'اعلام توسط مطب (بدون پرداخت آنلاین)';

  const availabilityMap = useMemo(() => {
    const map: Record<string, { freeCount: number; totalCount: number }> = {};
    for (const day of availability) {
      map[day.date] = { freeCount: day.freeCount, totalCount: day.totalPublished };
    }
    return map;
  }, [availability]);

  const activeDaySlots = useMemo(() => {
    const day = availability.find((d) => d.date === selectedDate);
    if (!day) return [];
    return day.slots.filter((slot) => {
      const hour = Number(slot.startTime.split(':')[0]);
      if (timeFilter === 'morning') return hour < 13;
      if (timeFilter === 'afternoon') return hour >= 13;
      return true;
    });
  }, [availability, selectedDate, timeFilter]);

  const handleContinueFromSchedule = async () => {
    if (!selectedSlot || submitting) return;
    setSubmitting(true);
    setStatusError(null);
    try {
      const hold = await api.holdSlot(selectedSlot.id);
      setHoldToken(hold.holdToken);
      setHoldExpiresAt(hold.expiresAt);
      setIdempotencyKey(`web-${selectedSlot.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      setStep('patient');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          await onRefreshAvailability();
          setSelectedSlot(null);
          setStatusError({ variant: 'slot_full', message: err.message });
        } else if (err.status === 0) {
          setStatusError({ variant: 'network_error', message: err.message });
        } else {
          setFormErrors({ general: err.message });
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const validatePatientForm = (): boolean => {
    const errors: Record<string, string> = {};
    if (fullName.trim().length < 3) {
      errors.fullName = 'لطفاً نام و نام خانوادگی کامل (حداقل ۳ حرف) را وارد کنید.';
    }
    if (!normalizeIranMobile(mobile)) {
      errors.mobile = 'شماره همراه معتبر نیست. مثال صحیح: ۰۹۱۲۳۴۵۶۷۸۹';
    }
    if (!rulesAccepted) {
      errors.rulesAccepted = 'مطالعه و پذیرش قوانین نوبت‌دهی الزامی است.';
    }
    if (!privacyAccepted) {
      errors.privacyAccepted = 'پذیرش سیاست حفظ حریم خصوصی الزامی است.';
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleContinueToBaleStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validatePatientForm()) return;

    try {
      const norm = normalizeIranMobile(mobile);
      if (norm) {
        const status = await api.getBaleLinkStatus(norm);
        if (status.connected) {
          setBaleConnected(true);
          setBaleConsent(status.consentGranted);
        }
      }
    } catch {
      // Non-blocking check
    }
    setStep('bale');
  };

  const handleStartBaleLink = async () => {
    setBaleBusy(true);
    setBaleError(null);
    try {
      const data = await api.startBaleLink({ mobile, fullName });
      setBaleLinkData(data);
      setBaleChoice('connect');
    } catch (err) {
      setBaleError(err instanceof ApiError ? err.message : 'خطا در ایجاد کد اتصال بله.');
    } finally {
      setBaleBusy(false);
    }
  };

  const handleCompleteSandboxBaleLink = async () => {
    if (!baleLinkData) return;
    setBaleBusy(true);
    setBaleError(null);
    try {
      await api.completeBaleLink({
        oneTimeCode: baleLinkData.oneTimeCode,
        consentGranted: baleConsent,
      });
      setBaleConnected(true);
    } catch (err) {
      setBaleError(err instanceof ApiError ? err.message : 'تأیید اتصال بله ناموفق بود.');
    } finally {
      setBaleBusy(false);
    }
  };

  const handleFinalizeBooking = async (withBaleConsent: boolean) => {
    if (!selectedSlot || !selectedService || submitting) return;
    setSubmitting(true);
    setStatusError(null);
    try {
      const effectiveMethod: PaymentMethod =
        selectedService.feeToman > 0 ? paymentMethod : 'in_person';
      const result = await api.createAppointment(
        {
          slotId: selectedSlot.id,
          serviceId: selectedService.id,
          fullName: fullName.trim(),
          mobile,
          notes: notes.trim() || undefined,
          paymentMethod: effectiveMethod,
          channel: 'website',
          privacyAccepted,
          rulesAccepted,
          baleConsentRequested: withBaleConsent && baleConnected,
          holdToken: holdToken || undefined,
        },
        idempotencyKey
      );

      await onRefreshAvailability();

      if (effectiveMethod === 'online' && result.paymentSession) {
        setConfirmedAppointment(result.appointment);
        setPaymentSession(result.paymentSession);
        setStep('payment');
      } else {
        setConfirmedAppointment(result.appointment);
        setStep('confirmed');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          await onRefreshAvailability();
          setStatusError({ variant: 'slot_full', message: err.message });
        } else if (err.status === 0) {
          setStatusError({ variant: 'network_error', message: err.message });
        } else {
          setFormErrors({ general: err.message });
          setStep('patient');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOnlinePayment = async (outcome: 'success' | 'failed') => {
    if (!paymentSession || submitting) return;
    setSubmitting(true);
    try {
      const res = await api.verifyOnlinePayment({
        authorityToken: paymentSession.authorityToken,
        outcome,
        reason: outcome === 'failed' ? 'تراکنش در درگاه ناموفق یا لغو شد.' : undefined,
      });
      await onRefreshAvailability();
      if (res.paymentStatus === 'paid') {
        setConfirmedAppointment(res.appointment);
        setStep('confirmed');
      } else {
        setStatusError({
          variant: 'payment_failed',
          message: 'پرداخت آنلاین تأیید نشد و ظرفیت موقت مجدداً آزاد گردید. می‌توانید دوباره تلاش کنید.',
        });
      }
    } catch (err) {
      setStatusError({
        variant: 'payment_failed',
        message: err instanceof ApiError ? err.message : 'خطا در اعتبارسنجی پرداخت در سرور.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyCode = () => {
    if (!confirmedAppointment) return;
    navigator.clipboard?.writeText(confirmedAppointment.trackingCode).catch(() => {});
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 2000);
  };

  if (statusError) {
    return (
      <StatusView
        variant={statusError.variant}
        description={statusError.message}
        primaryLabel="انتخاب ساعت جدید"
        onPrimaryAction={() => {
          setStatusError(null);
          setHoldToken(null);
          setHoldExpiresAt(null);
          setSelectedSlot(null);
          setStep('schedule');
          onRefreshAvailability();
        }}
        secondaryLabel="بازگشت به صفحه اصلی"
        onSecondaryAction={onGoHome}
      />
    );
  }

  const stepIndex = { schedule: 1, patient: 2, bale: 3, payment: 4, confirmed: 5 }[step];
  const minsLeft = Math.floor(remainingSeconds / 60);
  const secsLeft = remainingSeconds % 60;

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 pb-24">
      {/* Header + 4-step progress indicator */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-8 no-print">
        <div>
          <p className="text-xs font-medium text-[#557568] mb-1">
            {doctor.fullName} · {doctor.specialty}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#292D2B]">درخواست نوبت حضوری</h1>
        </div>

        <ol className="flex items-center gap-2 sm:gap-4 text-xs text-[#737873] overflow-x-auto pb-1">
          {[
            { num: 1, label: 'خدمت و زمان' },
            { num: 2, label: 'اطلاعات شما' },
            { num: 3, label: 'بله و جمع‌بندی' },
            { num: 4, label: 'کد پیگیری' },
          ].map((s) => {
            const active = stepIndex === s.num || (step === 'confirmed' && s.num === 4);
            const done = stepIndex > s.num;
            return (
              <li
                key={s.num}
                className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  active ? 'text-[#456256] font-bold' : done ? 'text-[#292D2B]' : 'text-[#8E938F]'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] tabular-nums ${
                    active
                      ? 'bg-[#557568] text-white'
                      : done
                        ? 'bg-[#F1F5F3] text-[#456256] border border-[#D4E0DA]'
                        : 'bg-[#F4EFE7] text-[#737873]'
                  }`}
                >
                  {done ? <Check className="w-3.5 h-3.5" /> : toPersianDigits(s.num)}
                </span>
                <span>{s.label}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Hold countdown bar */}
      {holdToken && step !== 'confirmed' && remainingSeconds > 0 && (
        <div className="mb-6 bg-[#F1F5F3] border border-[#D4E0DA] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[#292D2B] no-print">
          <span className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#557568]" />
            ساعت انتخابی شما به مدت ۱۰ دقیقه به‌صورت موقت برای شما نگهداری شده است.
          </span>
          <span className="font-bold text-[#456256] tabular-nums">
            زمان باقی‌مانده: {toPersianDigits(String(minsLeft).padStart(2, '0'))}:
            {toPersianDigits(String(secsLeft).padStart(2, '0'))}
          </span>
        </div>
      )}

      {/* STEP 1: SERVICE, DATE & TIME SLOT */}
      {step === 'schedule' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-6">
            {/* Service Selector */}
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5">
              <h2 className="text-base font-bold text-[#292D2B] mb-1">۱. انتخاب خدمت و نوع مراجعه</h2>
              <p className="text-xs text-[#737873] mb-4">
                نزدیک‌ترین گزینه را انتخاب کنید؛ اگر مطمئن نیستید گزینه «نمی‌دانم / نیاز به راهنمایی» را بزنید.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {doctor.services.map((srv) => {
                  const active = srv.id === selectedServiceId;
                  return (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() => setSelectedServiceId(srv.id)}
                      className={`text-right p-4 rounded-xl border transition-all cursor-pointer ${
                        active
                          ? 'border-[#557568] bg-[#F1F5F3]'
                          : 'border-[#E8E4DE] bg-white hover:bg-[#FAF7F2]'
                      }`}
                    >
                      <p className="text-sm font-bold text-[#292D2B] mb-1">{srv.title}</p>
                      <p className="text-xs text-[#737873] leading-5 line-clamp-2">{srv.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Shamsi Calendar */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-bold text-[#292D2B]">۲. انتخاب تاریخ از تقویم شمسی</h2>
                <button
                  type="button"
                  onClick={() => onRefreshAvailability()}
                  className="text-xs text-[#456256] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  به‌روزرسانی ظرفیت
                </button>
              </div>
              <JalaliCalendar
                selectedIso={selectedDate}
                onSelectDate={(iso) => {
                  setSelectedDate(iso);
                  setSelectedSlot(null);
                }}
                availabilityMap={availabilityMap}
              />
            </div>

            {/* Available Time Slots */}
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-bold text-[#292D2B]">۳. انتخاب ساعت آزاد</h2>
                  {selectedDate && (
                    <p className="text-xs text-[#535955] mt-0.5">{formatJalaliFull(selectedDate)}</p>
                  )}
                </div>

                <div className="flex items-center gap-1 p-1 bg-[#F4EFE7] rounded-xl self-start">
                  {[
                    { id: 'all', label: 'همه ساعت‌ها' },
                    { id: 'morning', label: 'صبح' },
                    { id: 'afternoon', label: 'عصر' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTimeFilter(f.id as 'all' | 'morning' | 'afternoon')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        timeFilter === f.id
                          ? 'bg-white text-[#292D2B] shadow-sm'
                          : 'text-[#737873] hover:text-[#292D2B]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {activeDaySlots.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#737873]">
                  در این روز یا بازه زمانی ساعت آزاد منتشرشده‌ای وجود ندارد. لطفاً روز دیگری را از
                  تقویم انتخاب کنید.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {activeDaySlots.map((slot) => {
                    const isAvailable = slot.bookingStatus === 'available';
                    const isSelected = selectedSlot?.id === slot.id;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        disabled={!isAvailable}
                        onClick={() => setSelectedSlot(slot)}
                        className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-center transition-all tabular-nums ${
                          isSelected
                            ? 'bg-[#557568] border-[#557568] text-white font-bold shadow-sm'
                            : isAvailable
                              ? 'bg-white border-[#E8E4DE] text-[#292D2B] hover:border-[#557568] hover:bg-[#F1F5F3]/70 font-semibold cursor-pointer'
                              : 'bg-[#FAF7F2] border-[#E8E4DE] text-[#A8A39B] line-through cursor-not-allowed'
                        }`}
                      >
                        <span className="block text-sm">
                          {toPersianDigits(slot.startTime)} تا {toPersianDigits(slot.endTime)}
                        </span>
                        <span
                          className={`block text-[11px] mt-0.5 ${
                            isSelected
                              ? 'text-white/85'
                              : isAvailable
                                ? 'text-[#456256]'
                                : 'text-[#A8A39B]'
                          }`}
                        >
                          {isAvailable ? 'آزاد' : slot.bookingStatus === 'held' ? 'در حال رزرو' : 'تکمیل'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Sticky Selection Summary */}
          <aside className="lg:col-span-4 lg:sticky lg:top-24">
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5 sm:p-6 space-y-5">
              <h3 className="text-base font-bold text-[#292D2B] pb-3 border-b border-[#E8E4DE]">
                خلاصه انتخاب شما
              </h3>
              <dl className="space-y-3.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-[#737873]">خدمت:</dt>
                  <dd className="font-semibold text-[#292D2B] text-left">
                    {selectedService?.title || '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#737873]">تاریخ شمسی:</dt>
                  <dd className="font-medium text-[#292D2B] text-left">
                    {selectedDate ? formatJalaliFull(selectedDate) : 'انتخاب نشده'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[#737873]">ساعت:</dt>
                  <dd className="font-bold text-[#456256] tabular-nums">
                    {selectedSlot
                      ? `${toPersianDigits(selectedSlot.startTime)} تا ${toPersianDigits(selectedSlot.endTime)}`
                      : 'انتخاب نشده'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 pt-3 border-t border-[#E8E4DE]">
                  <dt className="text-[#737873]">تعرفه:</dt>
                  <dd className="font-semibold text-[#292D2B] text-xs text-left tabular-nums">
                    {selectedService ? feeDisplay(selectedService.feeToman) : '—'}
                  </dd>
                </div>
              </dl>

              <button
                type="button"
                disabled={!selectedSlot || submitting}
                onClick={handleContinueFromSchedule}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#557568] hover:bg-[#456256] disabled:bg-[#C6CFCB] disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {submitting ? 'در حال بررسی ظرفیت...' : 'ادامه و ورود اطلاعات شما'}
              </button>
              <p className="text-xs text-[#737873] leading-5">
                ثبت درخواست هزینه‌ای ندارد و ساعت انتخابی تا ۱۰ دقیقه در سرور برای شما نگه داشته می‌شود.
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* STEP 2: PATIENT INFORMATION */}
      {step === 'patient' && (
        <div className="max-w-3xl mx-auto">
          <form
            onSubmit={handleContinueToBaleStep}
            noValidate
            className="bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6"
          >
            <div className="flex items-center justify-between pb-4 border-b border-[#E8E4DE]">
              <div>
                <h2 className="text-xl font-bold text-[#292D2B]">اطلاعات تماس مراجعه‌کننده</h2>
                <p className="text-xs text-[#737873] mt-1">
                  تنها اطلاعات ضروری برای هماهنگی و تأیید نوبت دریافت می‌شود.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep('schedule')}
                className="text-xs font-medium text-[#535955] hover:text-[#292D2B] inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" />
                تغییر ساعت
              </button>
            </div>

            {formErrors.general && (
              <div className="p-3.5 rounded-xl bg-[#FDF2F2] border border-[#EBCACA] text-sm text-[#B85252]">
                {formErrors.general}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label htmlFor="patient-name" className="block text-sm font-bold text-[#292D2B] mb-2">
                  نام و نام خانوادگی <span className="text-[#B85252]">*</span>
                </label>
                <input
                  id="patient-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="مثال: سارا محمدی"
                  className="w-full min-h-[46px] px-4 rounded-xl border border-[#D8D3CB] bg-white text-sm text-[#292D2B] focus:border-[#557568] focus:ring-2 focus:ring-[#557568]/15"
                />
                {formErrors.fullName && (
                  <p className="text-xs text-[#B85252] mt-1.5">{formErrors.fullName}</p>
                )}
              </div>

              <div>
                <label htmlFor="patient-mobile" className="block text-sm font-bold text-[#292D2B] mb-2">
                  شماره تلفن همراه <span className="text-[#B85252]">*</span>
                </label>
                <input
                  id="patient-mobile"
                  type="tel"
                  dir="ltr"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="09123456789"
                  className="w-full min-h-[46px] px-4 rounded-xl border border-[#D8D3CB] bg-white text-sm text-left text-[#292D2B] tabular-nums focus:border-[#557568] focus:ring-2 focus:ring-[#557568]/15"
                />
                {formErrors.mobile && (
                  <p className="text-xs text-[#B85252] mt-1.5">{formErrors.mobile}</p>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="patient-notes" className="block text-sm font-bold text-[#292D2B] mb-2">
                توضیح کوتاه برای پذیرش (اختیاری — از ثبت شرح حال حساس در این فیلد خودداری کنید)
              </label>
              <textarea
                id="patient-notes"
                rows={2}
                maxLength={250}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: مراجعه اول جهت مراقبت بارداری"
                className="w-full px-4 py-3 rounded-xl border border-[#D8D3CB] bg-white text-sm text-[#292D2B] focus:border-[#557568] focus:ring-2 focus:ring-[#557568]/15"
              />
            </div>

            {/* Payment Method Selection (only show online option when service has a published fee > 0) */}
            {selectedService && selectedService.feeToman > 0 && (
              <div>
                <p className="text-sm font-bold text-[#292D2B] mb-3">انتخاب روش پرداخت</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {doctor.inPersonPaymentEnabled && (
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('in_person')}
                      className={`p-4 rounded-xl border text-right transition-all cursor-pointer flex items-start gap-3 ${
                        paymentMethod === 'in_person'
                          ? 'border-[#557568] bg-[#F1F5F3]'
                          : 'border-[#E8E4DE] hover:bg-[#FAF7F2]'
                      }`}
                    >
                      <Wallet className="w-5 h-5 text-[#557568] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-bold text-[#292D2B]">پرداخت حضوری در مطب</p>
                        <p className="text-xs text-[#535955] mt-1">
                          نوبت شما بلافاصله ثبت می‌شود و هزینه هنگام مراجعه پرداخت می‌گردد.
                        </p>
                      </div>
                    </button>
                  )}

                  {doctor.onlinePaymentEnabled && (
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('online')}
                      className={`p-4 rounded-xl border text-right transition-all cursor-pointer flex items-start gap-3 ${
                        paymentMethod === 'online'
                          ? 'border-[#557568] bg-[#F1F5F3]'
                          : 'border-[#E8E4DE] hover:bg-[#FAF7F2]'
                      }`}
                    >
                      <CreditCard className="w-5 h-5 text-[#557568] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-bold text-[#292D2B]">پرداخت آنلاین</p>
                        <p className="text-xs text-[#535955] mt-1">
                          مبلغ {formatToman(selectedService.feeToman)} پس از تأیید درگاه ثبت می‌شود.
                        </p>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Rules & Privacy */}
            <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-3 text-xs text-[#535955]">
              <p className="font-bold text-[#292D2B]">قوانین نوبت‌دهی و حفظ حریم خصوصی</p>
              <p className="leading-6">{doctor.visitInstructions}</p>

              <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={rulesAccepted}
                  onChange={(e) => setRulesAccepted(e.target.checked)}
                  className="mt-1 w-4 h-4 accent-[#557568]"
                />
                <span className="text-[#292D2B]">
                  قوانین نوبت‌دهی و ضوابط لغو (تا {toPersianDigits(doctor.cancellationHoursLimit)} ساعت پیش از ویزیت) را می‌پذیرم.
                </span>
              </label>
              {formErrors.rulesAccepted && (
                <p className="text-xs text-[#B85252]">{formErrors.rulesAccepted}</p>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={privacyAccepted}
                  onChange={(e) => setPrivacyAccepted(e.target.checked)}
                  className="mt-1 w-4 h-4 accent-[#557568]"
                />
                <span className="text-[#292D2B]">
                  ذخیره حداقل اطلاعات تماس صرفاً برای هماهنگی نوبت و سیاست حریم خصوصی مطب را می‌پذیرم.
                </span>
              </label>
              {formErrors.privacyAccepted && (
                <p className="text-xs text-[#B85252]">{formErrors.privacyAccepted}</p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                ادامه به جمع‌بندی و تأیید نهایی
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STEP 3: FINAL SUMMARY & OPTIONAL BALE CONNECTION */}
      {step === 'bale' && (
        <div className="max-w-3xl mx-auto bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between pb-4 border-b border-[#E8E4DE]">
            <div>
              <h2 className="text-xl font-bold text-[#292D2B]">جمع‌بندی نهایی و اتصال اختیاری بله</h2>
              <p className="text-xs text-[#737873] mt-1">
                اطلاعات زیر را بررسی کنید؛ اتصال به بله کاملاً اختیاری است.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStep('patient')}
              className="text-xs font-medium text-[#535955] hover:text-[#292D2B] inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              ویرایش اطلاعات
            </button>
          </div>

          {/* Summary Card */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] text-xs sm:text-sm">
            <div>
              <dt className="text-[#737873] mb-0.5">خدمت انتخابی</dt>
              <dd className="font-bold text-[#292D2B]">{selectedService?.title}</dd>
            </div>
            <div>
              <dt className="text-[#737873] mb-0.5">تاریخ و ساعت</dt>
              <dd className="font-bold text-[#456256] tabular-nums">
                {selectedDate ? formatJalaliFull(selectedDate) : '—'} ·{' '}
                {selectedSlot ? toPersianDigits(selectedSlot.startTime) : ''}
              </dd>
            </div>
            <div>
              <dt className="text-[#737873] mb-0.5">نام و نام خانوادگی</dt>
              <dd className="font-semibold text-[#292D2B]">{fullName}</dd>
            </div>
            <div>
              <dt className="text-[#737873] mb-0.5">شماره تماس</dt>
              <dd className="font-semibold text-[#292D2B] tabular-nums" dir="ltr">
                {toPersianDigits(mobile)}
              </dd>
            </div>
          </dl>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Option A: Connect Bale */}
            <div
              className={`p-5 rounded-2xl border transition-all flex flex-col justify-between ${
                baleConnected || baleChoice === 'connect'
                  ? 'border-[#557568] bg-[#F1F5F3]/70'
                  : 'border-[#E8E4DE] bg-white'
              }`}
            >
              <div>
                <div className="w-10 h-10 rounded-xl bg-[#F1F5F3] text-[#557568] flex items-center justify-center mb-4">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-[#292D2B] mb-2">
                  اتصال به بله و دریافت یادآوری
                </h3>
                <p className="text-xs text-[#535955] leading-6 mb-4">
                  با کد یک‌بارمصرف به ربات <span className="font-mono-code">@{doctor.baleBotUsername}</span>{' '}
                  متصل شوید تا پیام تأیید و یادآوری ویزیت در بله ارسال شود.
                </p>
              </div>

              {baleConnected ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-[#EEF7F3] border border-[#BFE0D1] text-xs font-semibold text-[#2F6B52] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    حساب بله شما با موفقیت متصل است.
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleFinalizeBooking(true)}
                    className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    {submitting ? 'در حال ثبت نوبت...' : 'ثبت قطعی نوبت با اطلاع‌رسانی بله'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={baleBusy}
                  onClick={handleStartBaleLink}
                  className="w-full min-h-[46px] px-5 py-2.5 rounded-xl border border-[#557568] text-[#456256] hover:bg-[#557568] hover:text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {baleBusy ? 'در حال صدور کد اتصال...' : 'دریافت کد اتصال یک‌بارمصرف بله'}
                </button>
              )}
            </div>

            {/* Option B: Confirm WITHOUT Bale */}
            <div className="p-5 rounded-2xl border border-[#E8E4DE] bg-white flex flex-col justify-between">
              <div>
                <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] text-[#535955] flex items-center justify-center mb-4">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-[#292D2B] mb-2">ثبت قطعی نوبت بدون بله</h3>
                <p className="text-xs text-[#535955] leading-6 mb-4">
                  بدون نیاز به حساب پیام‌رسان بله نوبت خود را نهایی کنید و رسید به همراه کد پیگیری
                  را بلافاصله دریافت نمایید.
                </p>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={() => handleFinalizeBooking(false)}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {submitting ? 'در حال ثبت نوبت...' : 'تأیید و ثبت نهایی نوبت'}
              </button>
            </div>
          </div>

          {baleLinkData && !baleConnected && (
            <div className="p-5 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-[#292D2B]">کد اتصال یک‌بارمصرف (معتبر تا ۱۰ دقیقه)</p>
                <span className="text-xs text-[#737873]">
                  وضعیت بازو: {baleLinkData.mode === 'live' ? 'متصل به سرور بله' : 'حالت آزمایشی داخلی'}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-white border border-[#E8E4DE]">
                <span className="font-mono-code text-lg font-bold tracking-widest text-[#456256]">
                  {baleLinkData.oneTimeCode}
                </span>
                <a
                  href={baleLinkData.botDeepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#456256] hover:underline"
                >
                  <span>باز کردن بازوی @{baleLinkData.botUsername} در بله</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[#292D2B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={baleConsent}
                  onChange={(e) => setBaleConsent(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#557568]"
                />
                <span>رضایت دارم پیام‌های تأیید و یادآوری نوبت از طریق بازوی بله ارسال شود.</span>
              </label>

              {baleError && (
                <p className="text-xs text-[#B85252] bg-[#FDF2F2] p-3 rounded-lg">{baleError}</p>
              )}

              {baleLinkData.mode === 'sandbox' && (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E8E4DE]">
                  <p className="text-xs text-[#737873]">
                    برای تست جریان اتصال در محیط پیش‌نمایش می‌توانید تأیید کد را شبیه‌سازی کنید.
                  </p>
                  <button
                    type="button"
                    disabled={baleBusy}
                    onClick={handleCompleteSandboxBaleLink}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold cursor-pointer"
                  >
                    {baleBusy ? 'در حال تأیید...' : 'تأیید اتصال کد در حالت آزمایشی'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 4: ONLINE PAYMENT GATEWAY (if fee > 0 & online selected) */}
      {step === 'payment' && paymentSession && confirmedAppointment && (
        <div className="max-w-xl mx-auto bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F1F5F3] text-[#557568] flex items-center justify-center mb-4">
              <CreditCard className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-[#292D2B]">تأیید پرداخت آنلاین</h2>
            <p className="text-xs text-[#737873] mt-1">
              {paymentSession.mode === 'sandbox'
                ? 'درگاه آزمایشی — نتیجه پرداخت صرفاً پس از اعتبارسنجی سرور نهایی می‌شود.'
                : 'درگاه پرداخت امن بانکی'}
            </p>
          </div>

          <dl className="bg-[#FAF7F2] border border-[#E8E4DE] rounded-xl p-4 space-y-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-[#737873]">کد پیگیری:</dt>
              <dd className="font-mono-code font-bold text-[#292D2B]">
                {confirmedAppointment.trackingCode}
              </dd>
            </div>
            <div className="flex justify-between pt-2 border-t border-[#E8E4DE]">
              <dt className="text-[#737873]">مبلغ:</dt>
              <dd className="font-bold text-[#456256] tabular-nums">
                {formatToman(paymentSession.amountToman)}
              </dd>
            </div>
          </dl>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleVerifyOnlinePayment('success')}
              className="min-h-[48px] px-5 py-3 rounded-xl bg-[#43866B] hover:bg-[#356F58] text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {submitting ? 'در حال اعتبارسنجی...' : 'تکمیل و تأیید پرداخت موفق'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleVerifyOnlinePayment('failed')}
              className="min-h-[48px] px-5 py-3 rounded-xl border border-[#EBCACA] bg-[#FDF2F2] hover:bg-[#F9E4E4] text-[#B85252] text-sm font-semibold transition-colors cursor-pointer"
            >
              انصراف / پرداخت ناموفق
            </button>
          </div>
        </div>
      )}

      {/* STEP 5: CONFIRMED RECEIPT WITH PRINT & COPY */}
      {step === 'confirmed' && confirmedAppointment && (
        <div className="max-w-2xl mx-auto bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6 print-receipt">
          <div className="text-center pb-5 border-b border-[#E8E4DE]">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EEF7F3] text-[#43866B] flex items-center justify-center mb-3">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#292D2B] mb-1.5">
              نوبت شما با موفقیت ثبت شد
            </h2>
            <p className="text-xs sm:text-sm text-[#535955]">
              کد پیگیری زیر را نزد خود نگهداری کنید؛ هر زمان می‌توانید وضعیت نوبت را پیگیری یا چاپ کنید.
            </p>

            <div className="mt-4 inline-flex items-center gap-3 px-5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE]">
              <span className="text-xs text-[#737873]">کد پیگیری:</span>
              <span
                data-testid="confirmed-tracking-code"
                className="font-mono-code text-lg font-bold text-[#456256] tracking-wider"
              >
                {confirmedAppointment.trackingCode}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="text-xs font-semibold text-[#557568] hover:underline inline-flex items-center gap-1 no-print cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedCode ? 'کپی شد' : 'کپی'}
              </button>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">پزشک</dt>
              <dd className="font-bold text-[#292D2B]">{confirmedAppointment.doctorName}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">خدمت</dt>
              <dd className="font-semibold text-[#292D2B]">{confirmedAppointment.serviceTitle}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">تاریخ شمسی</dt>
              <dd className="font-bold text-[#456256]">{formatJalaliFull(confirmedAppointment.slotDate)}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">ساعت مراجعه</dt>
              <dd className="font-bold text-[#456256] tabular-nums">
                {toPersianDigits(confirmedAppointment.startTime)} تا {toPersianDigits(confirmedAppointment.endTime)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">نام مراجعه‌کننده</dt>
              <dd className="font-semibold text-[#292D2B]">{confirmedAppointment.patientName}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">اطلاع‌رسانی بله</dt>
              <dd className="font-semibold text-[#292D2B]">
                {confirmedAppointment.baleConnected && confirmedAppointment.baleConsentGranted
                  ? 'فعال — در صف ارسال'
                  : 'ثبت بدون بله (کد پیگیری معتبر است)'}
              </dd>
            </div>
          </dl>

          <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE] text-xs text-[#535955] space-y-1.5">
            <p className="font-bold text-[#292D2B] flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#557568]" />
              {confirmedAppointment.clinicName}
            </p>
            <p className="leading-6">{confirmedAppointment.clinicAddress}</p>
            <p className="leading-6">{confirmedAppointment.visitInstructions}</p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1 no-print">
            <button
              type="button"
              onClick={() => onGoToMyAppointments(confirmedAppointment.trackingCode)}
              className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold cursor-pointer"
            >
              پیگیری درخواست
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl border border-[#E8E4DE] bg-white hover:bg-[#FAF7F2] text-[#292D2B] text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              چاپ رسید نوبت
            </button>
            <button
              type="button"
              onClick={onGoHome}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl text-[#535955] hover:text-[#292D2B] text-sm font-medium cursor-pointer"
            >
              بازگشت به خانه
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
