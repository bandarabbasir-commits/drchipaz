import {
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Home,
  Link2,
  MapPin,
  Phone,
  ShieldCheck,
  Stethoscope,
  Unlink,
  User,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { JalaliCalendar } from '../components/JalaliCalendar';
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

type MiniScreen =
  | 'home'
  | 'doctor'
  | 'date'
  | 'time'
  | 'patient'
  | 'confirm'
  | 'my_appointments'
  | 'appointment_detail'
  | 'cancel_appointment'
  | 'account'
  | 'guide'
  | 'contact';

interface MiniAppPageProps {
  doctor: DoctorProfile;
  availability: AvailabilityDay[];
  onRefreshAvailability: () => Promise<void>;
}

const MINI_SCREENS_META: Array<{ id: MiniScreen; label: string }> = [
  { id: 'home', label: '۱. خانه مینی‌اپ' },
  { id: 'doctor', label: '۲. معرفی پزشک' },
  { id: 'date', label: '۳. انتخاب تاریخ' },
  { id: 'time', label: '۴. انتخاب ساعت' },
  { id: 'patient', label: '۵. اطلاعات بیمار' },
  { id: 'confirm', label: '۶. تأیید رزرو' },
  { id: 'my_appointments', label: '۷. نوبت‌های من' },
  { id: 'appointment_detail', label: '۸. جزئیات نوبت' },
  { id: 'cancel_appointment', label: '۹. لغو نوبت' },
  { id: 'account', label: '۱۰. مدیریت حساب بله' },
  { id: 'guide', label: '۱۱. راهنمای مراجعه' },
  { id: 'contact', label: '۱۲. تماس و نشانی مطب' },
];

export function MiniAppPage({
  doctor,
  availability,
  onRefreshAvailability,
}: MiniAppPageProps) {
  const [screen, setScreen] = useState<MiniScreen>('home');
  const [authState, setAuthState] = useState<{
    loading: boolean;
    mode: 'live_verified' | 'sandbox';
    baleUser: {
      baleUserId: string;
      baleChatId: string;
      displayName: string;
      username: string;
    } | null;
    linkedPatient: {
      id: number;
      fullName: string;
      mobile: string;
      consentGranted: boolean;
    } | null;
    error: string | null;
  }>({
    loading: true,
    mode: 'sandbox',
    baleUser: null,
    linkedPatient: null,
    error: null,
  });

  // Booking flow states inside Mini App
  const [serviceId, setServiceId] = useState<number>(doctor.services[0]?.id || 1);
  const [selectedDate, setSelectedDate] = useState<string | null>(
    availability.find((d) => d.freeCount > 0)?.date ?? null
  );
  const [selectedSlot, setSelectedSlot] = useState<PublicSlot | null>(null);
  const [holdToken, setHoldToken] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('in_person');
  const [consentMessages, setConsentMessages] = useState(true);
  const [rulesAccepted, setRulesAccepted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [confirmedAppt, setConfirmedAppt] = useState<AppointmentRecord | null>(null);
  const [appointments, setAppointments] = useState<{
    upcoming: AppointmentRecord[];
    past: AppointmentRecord[];
  }>({ upcoming: [], past: [] });
  const [selectedAppt, setSelectedAppt] = useState<AppointmentRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Server-side Mini App auth verification on mount
  useEffect(() => {
    const win = window as unknown as {
      Bale?: { WebApp?: { initData?: string } };
      Telegram?: { WebApp?: { initData?: string } };
    };
    const nativeInitData = win.Bale?.WebApp?.initData || '';
    const initDataToVerify =
      nativeInitData ||
      'sandbox=1&user_id=bale_sample_101&first_name=%D9%85%D8%B1%DB%8C%D9%85&last_name=%D8%B1%D8%B6%D8%A7%DB%8C%DB%8C&username=maryam_sample';

    api
      .authBaleMiniApp(initDataToVerify)
      .then((res) => {
        setAuthState({
          loading: false,
          mode: res.mode,
          baleUser: res.baleUser,
          linkedPatient: res.linkedPatient,
          error: null,
        });
        if (res.linkedPatient) {
          setFullName(res.linkedPatient.fullName);
          setMobile(res.linkedPatient.mobile);
          setConsentMessages(res.linkedPatient.consentGranted);
        }
      })
      .catch((err) => {
        setAuthState((prev) => ({
          ...prev,
          loading: false,
          error: err instanceof ApiError ? err.message : 'خطا در اعتبارسنجی مینی‌اپ بله.',
        }));
      });
  }, []);

  const loadMiniAppAppointments = async () => {
    if (!authState.baleUser) return;
    try {
      const data = await api.getMyAppointments({
        baleUserId: authState.baleUser.baleUserId,
      });
      setAppointments(data);
      if (!selectedAppt && data.upcoming[0]) {
        setSelectedAppt(data.upcoming[0]);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (authState.baleUser) {
      loadMiniAppAppointments();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState.baleUser]);

  const availabilityMap = useMemo(() => {
    const map: Record<string, { freeCount: number; totalCount: number }> = {};
    for (const d of availability) {
      map[d.date] = { freeCount: d.freeCount, totalCount: d.totalPublished };
    }
    return map;
  }, [availability]);

  const activeDaySlots = useMemo(() => {
    const day = availability.find((d) => d.date === selectedDate);
    return day ? day.slots.filter((s) => s.bookingStatus === 'available') : [];
  }, [availability, selectedDate]);

  const handleSelectSlot = async (slot: PublicSlot) => {
    setBusy(true);
    setErrMsg(null);
    try {
      const hold = await api.holdSlot(slot.id);
      setSelectedSlot(slot);
      setHoldToken(hold.holdToken);
      setScreen('patient');
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'این ساعت هم‌اکنون در دسترس نیست.');
      await onRefreshAvailability();
    } finally {
      setBusy(false);
    }
  };

  const handleMiniBookSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    if (fullName.trim().length < 3) {
      setErrMsg('نام و نام خانوادگی معتبر وارد کنید.');
      return;
    }
    if (!normalizeIranMobile(mobile)) {
      setErrMsg('شماره همراه معتبر نیست (مثال: ۰۹۱۲۳۴۵۶۷۸۹).');
      return;
    }
    if (!selectedSlot) {
      setErrMsg('ابتدا تاریخ و ساعت را انتخاب کنید.');
      setScreen('date');
      return;
    }

    setBusy(true);
    try {
      const res = await api.createAppointment(
        {
          slotId: selectedSlot.id,
          serviceId,
          fullName: fullName.trim(),
          mobile,
          paymentMethod,
          channel: 'bale_miniapp',
          privacyAccepted: rulesAccepted,
          rulesAccepted,
          baleConsentRequested: consentMessages,
          holdToken: holdToken || undefined,
          baleUserId: authState.baleUser?.baleUserId,
          baleChatId: authState.baleUser?.baleChatId,
          baleUsername: authState.baleUser?.username,
        },
        `miniapp-${selectedSlot.id}-${Date.now()}`
      );
      if (paymentMethod === 'online' && res.paymentSession) {
        const verified = await api.verifyOnlinePayment({
          authorityToken: res.paymentSession.authorityToken,
          outcome: 'success',
        });
        setConfirmedAppt(verified.appointment);
      } else {
        setConfirmedAppt(res.appointment);
      }
      await onRefreshAvailability();
      await loadMiniAppAppointments();
      setScreen('confirm');
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'خطا در ثبت نوبت.');
    } finally {
      setBusy(false);
    }
  };

  const handleMiniCancel = async () => {
    if (!selectedAppt) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const cancelled = await api.cancelAppointment(selectedAppt.trackingCode, {
        mobile: selectedAppt.patientMobile,
        reason: cancelReason || 'لغو از مینی‌اپ بله',
      });
      setSelectedAppt(cancelled);
      setSuccessMsg('نوبت شما لغو شد و ظرفیت آن آزاد گردید.');
      await onRefreshAvailability();
      await loadMiniAppAppointments();
      setScreen('my_appointments');
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'امکان لغو نوبت وجود ندارد.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    if (!authState.linkedPatient) return;
    setBusy(true);
    try {
      await api.unlinkBaleAccount(authState.linkedPatient.mobile);
      setAuthState((prev) => ({ ...prev, linkedPatient: null }));
      setSuccessMsg('اتصال حساب بله با موفقیت قطع شد. نوبت‌های قبلی شما حفظ شده‌اند.');
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'خطا در قطع اتصال.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-24">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Desktop Left Info & 12-Screen Navigator (hidden on small mobile so mobile stays pure touch app) */}
        <aside className="hidden lg:block lg:col-span-5 space-y-5">
          <div className="bg-white border border-[#E8E4DE] rounded-2xl p-6 space-y-4">
            <div>
              <p className="text-xs font-medium text-[#557568] mb-1">
                مینی‌اپ یکپارچه پیام‌رسان بله · API مشترک
              </p>
              <h1 className="text-2xl font-bold text-[#292D2B]">
                تجربه موبایلی بومی درون بله
              </h1>
            </div>
            <p className="text-sm text-[#535955] leading-7">
              این مینی‌اپ دقیقاً به همان API و موتور قفل ظرفیت وب‌سایت متصل است. اعتبارسنجی
              داده‌های راه‌اندازی (<span className="font-mono-code">initData</span>) صرفاً در سرور
              انجام می‌شود و پیام‌های تأیید فقط در صورت وجود رضایت فعال در صف Outbox قرار می‌گیرند.
            </p>
            <div className="pt-3 border-t border-[#E8E4DE] text-xs text-[#535955] space-y-1.5">
              <p>
                وضعیت احراز هویت بله:{' '}
                <strong className="text-[#292D2B]">
                  {authState.mode === 'live_verified'
                    ? 'تأییدشده با امضای رسمی بله'
                    : 'حالت پیش‌نمایش آزمایشی (بدون توکن عملیاتی بله)'}
                </strong>
              </p>
              <p>
                شناسه بازو:{' '}
                <span className="font-mono-code text-[#557568]">@{doctor.baleBotUsername}</span>
              </p>
            </div>
          </div>

          <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5">
            <h2 className="text-sm font-bold text-[#292D2B] mb-3">
              دسترسی سریع به ۱۲ صفحه مینی‌اپ بله
            </h2>
            <div className="grid grid-cols-2 gap-2">
              {MINI_SCREENS_META.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setErrMsg(null);
                    setSuccessMsg(null);
                    setScreen(item.id);
                  }}
                  className={`text-right px-3 py-2.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                    screen === item.id
                      ? 'bg-[#557568] text-white font-semibold'
                      : 'bg-[#FAF7F2] text-[#3F4541] hover:bg-[#F4EFE7]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Main Interactive Mini App Viewport */}
        <div className="lg:col-span-7">
          <div className="bg-white border border-[#E8E4DE] rounded-3xl overflow-hidden flex flex-col min-h-[640px] max-w-md mx-auto lg:max-w-lg shadow-sm">
            {/* Compact Mini App Top Bar */}
            <div className="h-[54px] px-4 bg-white border-b border-[#E8E4DE] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {screen !== 'home' && (
                  <button
                    type="button"
                    aria-label="بازگشت به خانه مینی‌اپ"
                    onClick={() => setScreen('home')}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#F4EFE7] text-[#292D2B] cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
                <h2 className="text-sm font-bold text-[#292D2B] truncate">
                  {MINI_SCREENS_META.find((m) => m.id === screen)?.label.replace(/^[۰-۹]+\.\s*/, '') ||
                    doctor.clinicName}
                </h2>
              </div>
              <span className="text-[11px] font-medium text-[#557568] whitespace-nowrap shrink-0">
                {authState.mode === 'live_verified' ? 'بله تأییدشده' : 'پیش‌نمایش بله'}
              </span>
            </div>

            {/* Scrollable Screen Body */}
            <div className="flex-1 p-4 sm:p-5 overflow-y-auto space-y-4">
              {errMsg && (
                <div className="p-3 rounded-xl bg-[#FDF2F2] border border-[#F3D1D1] text-xs text-[#B85252]">
                  {errMsg}
                </div>
              )}
              {successMsg && (
                <div className="p-3 rounded-xl bg-[#EEF7F3] border border-[#C8E3D8] text-xs text-[#43866B]">
                  {successMsg}
                </div>
              )}

              {/* 1. HOME */}
              {screen === 'home' && (
                <div className="space-y-4">
                  <div className="p-5 rounded-2xl bg-[#557568] text-white space-y-3">
                    <p className="text-xs text-white/85">
                      خوش آمدید، {authState.baleUser?.displayName || 'مراجعه‌کننده گرامی'}
                    </p>
                    <h3 className="text-lg font-bold leading-snug">{doctor.clinicName}</h3>
                    <p className="text-xs text-white/90 leading-6">
                      نوبت خود را مستقیماً در مینی‌اپ بله انتخاب و ثبت قطعی کنید.
                    </p>
                    <button
                      type="button"
                      onClick={() => setScreen('date')}
                      className="w-full min-h-[44px] rounded-xl bg-white hover:bg-[#FAF7F2] text-[#557568] font-bold text-sm mt-2 transition-colors cursor-pointer"
                    >
                      دریافت نوبت جدید
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setScreen('my_appointments')}
                      className="p-4 rounded-2xl border border-[#E8E4DE] text-right hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                    >
                      <Calendar className="w-5 h-5 text-[#557568] mb-2" />
                      <p className="text-sm font-bold text-[#292D2B]">نوبت‌های من</p>
                      <p className="text-xs text-[#737873] mt-0.5 tabular-nums">
                        {toPersianDigits(appointments.upcoming.length)} نوبت آینده
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setScreen('doctor')}
                      className="p-4 rounded-2xl border border-[#E8E4DE] text-right hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                    >
                      <Stethoscope className="w-5 h-5 text-[#557568] mb-2" />
                      <p className="text-sm font-bold text-[#292D2B]">معرفی پزشک</p>
                      <p className="text-xs text-[#737873] mt-0.5">خدمات و تعرفه‌ها</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setScreen('guide')}
                      className="p-4 rounded-2xl border border-[#E8E4DE] text-right hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                    >
                      <BookOpen className="w-5 h-5 text-[#557568] mb-2" />
                      <p className="text-sm font-bold text-[#292D2B]">راهنمای مراجعه</p>
                      <p className="text-xs text-[#737873] mt-0.5">مدارک و قوانین</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setScreen('contact')}
                      className="p-4 rounded-2xl border border-[#E8E4DE] text-right hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                    >
                      <MapPin className="w-5 h-5 text-[#557568] mb-2" />
                      <p className="text-sm font-bold text-[#292D2B]">تماس و نشانی</p>
                      <p className="text-xs text-[#737873] mt-0.5">اطلاعات مطب</p>
                    </button>
                  </div>
                </div>
              )}

              {/* 2. DOCTOR PROFILE */}
              {screen === 'doctor' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE]">
                    <h3 className="text-base font-bold text-[#292D2B]">{doctor.fullName}</h3>
                    <p className="text-xs text-[#557568] font-medium mt-1">{doctor.specialty}</p>
                    <p className="text-xs text-[#535955] leading-6 mt-3">{doctor.bio}</p>
                  </div>
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[#292D2B]">خدمات قابل رزرو</p>
                    {doctor.services.map((s) => (
                      <div
                        key={s.id}
                        className="p-3.5 rounded-xl border border-[#E8E4DE] flex items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-sm font-semibold text-[#292D2B]">{s.title}</p>
                          <p className="text-xs text-[#737873] tabular-nums">
                            {toPersianDigits(s.durationMinutes)} دقیقه ·{' '}
                            {s.feeToman > 0 ? formatToman(s.feeToman) : 'اعلام توسط مطب'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setServiceId(s.id);
                            setScreen('date');
                          }}
                          className="min-h-[38px] px-3 rounded-lg bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold cursor-pointer"
                        >
                          رزرو
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. SELECT DATE */}
              {screen === 'date' && (
                <div className="space-y-4">
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {doctor.services.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setServiceId(s.id)}
                        className={`px-3 py-2 rounded-xl text-xs whitespace-nowrap shrink-0 border cursor-pointer ${
                          serviceId === s.id
                            ? 'bg-[#557568] border-[#557568] text-white font-semibold'
                            : 'bg-white border-[#E8E4DE] text-[#535955]'
                        }`}
                      >
                        {s.title}
                      </button>
                    ))}
                  </div>
                  <JalaliCalendar
                    compact
                    selectedIso={selectedDate}
                    onSelectDate={(iso) => {
                      setSelectedDate(iso);
                      setScreen('time');
                    }}
                    availabilityMap={availabilityMap}
                  />
                </div>
              )}

              {/* 4. SELECT TIME */}
              {screen === 'time' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-[#292D2B]">
                      {selectedDate ? formatJalaliFull(selectedDate) : 'ابتدا تاریخ را انتخاب کنید'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setScreen('date')}
                      className="text-xs text-[#557568] font-medium cursor-pointer"
                    >
                      تغییر تاریخ
                    </button>
                  </div>

                  {activeDaySlots.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#737873] border border-[#E8E4DE] rounded-2xl">
                      ساعت آزادی در این روز باقی نمانده است.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      {activeDaySlots.map((slot) => (
                        <button
                          key={slot.id}
                          type="button"
                          disabled={busy}
                          onClick={() => handleSelectSlot(slot)}
                          className="min-h-[48px] px-3 py-2.5 rounded-xl border border-[#E8E4DE] hover:border-[#557568] hover:bg-[#F1F5F3] text-sm font-semibold text-[#292D2B] tabular-nums transition-colors cursor-pointer"
                        >
                          {toPersianDigits(slot.startTime)} تا {toPersianDigits(slot.endTime)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 5. PATIENT INFO */}
              {screen === 'patient' && (
                <form onSubmit={handleMiniBookSubmit} className="space-y-4">
                  {selectedSlot && selectedDate && (
                    <div className="p-3.5 rounded-xl bg-[#F1F5F3] border border-[#D4E0DA] text-xs text-[#292D2B] flex items-center justify-between">
                      <span>{formatJalaliFull(selectedDate)}</span>
                      <strong className="text-[#557568] tabular-nums">
                        {toPersianDigits(selectedSlot.startTime)}
                      </strong>
                    </div>
                  )}

                  <div>
                    <label htmlFor="mini-name" className="block text-xs font-semibold text-[#292D2B] mb-1.5">
                      نام و نام خانوادگی
                    </label>
                    <input
                      id="mini-name"
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="نام کامل بیمار"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm"
                    />
                  </div>

                  <div>
                    <label htmlFor="mini-mobile" className="block text-xs font-semibold text-[#292D2B] mb-1.5">
                      شماره همراه (فقط با رضایت کاربر)
                    </label>
                    <input
                      id="mini-mobile"
                      type="tel"
                      dir="ltr"
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="09123456789"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm text-left tabular-nums"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('in_person')}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold cursor-pointer ${
                        paymentMethod === 'in_person'
                          ? 'border-[#557568] bg-[#F1F5F3] text-[#557568]'
                          : 'border-[#E8E4DE] text-[#535955]'
                      }`}
                    >
                      پرداخت حضوری
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentMethod('online')}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold cursor-pointer ${
                        paymentMethod === 'online'
                          ? 'border-[#557568] bg-[#F1F5F3] text-[#557568]'
                          : 'border-[#E8E4DE] text-[#535955]'
                      }`}
                    >
                      پرداخت آنلاین
                    </button>
                  </div>

                  <label className="flex items-start gap-2 text-xs text-[#535955] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentMessages}
                      onChange={(e) => setConsentMessages(e.target.checked)}
                      className="mt-0.5 accent-[#557568]"
                    />
                    <span>مجوز ارسال پیام تأیید و یادآوری در پیام‌رسان بله را می‌دهم.</span>
                  </label>

                  <label className="flex items-start gap-2 text-xs text-[#535955] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rulesAccepted}
                      onChange={(e) => setRulesAccepted(e.target.checked)}
                      className="mt-0.5 accent-[#557568]"
                    />
                    <span>قوانین نوبت‌دهی و حریم خصوصی را می‌پذیرم.</span>
                  </label>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[46px] rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors cursor-pointer"
                  >
                    {busy ? 'در حال ثبت قطعی...' : 'تأیید و ثبت نوبت'}
                  </button>
                </form>
              )}

              {/* 6. CONFIRMATION */}
              {screen === 'confirm' && (
                <div className="space-y-4 text-center py-3">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EEF7F3] text-[#43866B] flex items-center justify-center">
                    <CheckCircle2 className="w-7 h-7" />
                  </div>
                  <h3 className="text-lg font-bold text-[#292D2B]">نوبت شما قطعی شد</h3>
                  {confirmedAppt ? (
                    <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] text-right space-y-2 text-xs">
                      <p className="flex justify-between">
                        <span className="text-[#737873]">کد پیگیری:</span>
                        <strong className="font-mono-code text-[#557568]">
                          {confirmedAppt.trackingCode}
                        </strong>
                      </p>
                      <p className="flex justify-between">
                        <span className="text-[#737873]">تاریخ:</span>
                        <strong>{formatJalaliFull(confirmedAppt.slotDate)}</strong>
                      </p>
                      <p className="flex justify-between">
                        <span className="text-[#737873]">ساعت:</span>
                        <strong className="tabular-nums">{toPersianDigits(confirmedAppt.startTime)}</strong>
                      </p>
                      <p className="flex justify-between">
                        <span className="text-[#737873]">پیام بله:</span>
                        <strong>{confirmedAppt.baleConsentGranted ? 'در صف ارسال' : 'غیرفعال'}</strong>
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-[#737873]">
                      پس از تکمیل فرآیند رزرو، رسید قطعی نوبت در این صفحه نمایش داده می‌شود.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => setScreen('my_appointments')}
                    className="w-full min-h-[44px] rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold cursor-pointer"
                  >
                    مشاهده نوبت‌های من
                  </button>
                </div>
              )}

              {/* 7. MY APPOINTMENTS */}
              {screen === 'my_appointments' && (
                <div className="space-y-3">
                  {appointments.upcoming.length === 0 && appointments.past.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#737873] border border-[#E8E4DE] rounded-2xl">
                      نوبتی برای این حساب بله ثبت نشده است.
                    </div>
                  ) : (
                    [...appointments.upcoming, ...appointments.past].map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setSelectedAppt(a);
                          setScreen('appointment_detail');
                        }}
                        className="w-full text-right p-4 rounded-2xl border border-[#E8E4DE] hover:border-[#557568] transition-colors space-y-1.5 cursor-pointer"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono-code font-bold text-[#557568]">
                            {a.trackingCode}
                          </span>
                          <span className="text-[#535955]">
                            {a.status === 'confirmed' ? 'قطعی‌شده' : a.status === 'cancelled' ? 'لغوشده' : a.status}
                          </span>
                        </div>
                        <p className="text-sm font-bold text-[#292D2B]">{a.serviceTitle}</p>
                        <p className="text-xs text-[#737873] tabular-nums">
                          {formatJalaliFull(a.slotDate)} · ساعت {toPersianDigits(a.startTime)}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* 8. APPOINTMENT DETAILS */}
              {screen === 'appointment_detail' && (
                <div className="space-y-4">
                  {selectedAppt ? (
                    <>
                      <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-2.5 text-xs">
                        <div className="flex justify-between">
                          <span className="text-[#737873]">کد پیگیری:</span>
                          <strong className="font-mono-code text-[#557568]">
                            {selectedAppt.trackingCode}
                          </strong>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#737873]">خدمت:</span>
                          <strong>{selectedAppt.serviceTitle}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#737873]">زمان:</span>
                          <strong className="tabular-nums">
                            {formatJalaliFull(selectedAppt.slotDate)} · {toPersianDigits(selectedAppt.startTime)}
                          </strong>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#737873]">پرداخت:</span>
                          <strong>
                            {selectedAppt.paymentStatus === 'paid' ? 'پرداخت‌شده' : 'حضوری در مطب'}
                          </strong>
                        </div>
                      </div>

                      {selectedAppt.canCancel && (
                        <button
                          type="button"
                          onClick={() => setScreen('cancel_appointment')}
                          className="w-full min-h-[44px] rounded-xl border border-[#F3D1D1] bg-[#FDF2F2] text-[#B85252] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <XCircle className="w-4 h-4" />
                          درخواست لغو نوبت
                        </button>
                      )}
                    </>
                  ) : (
                    <p className="text-xs text-[#737873] text-center py-6">
                      ابتدا یک نوبت را از فهرست «نوبت‌های من» انتخاب کنید.
                    </p>
                  )}
                </div>
              )}

              {/* 9. CANCEL APPOINTMENT */}
              {screen === 'cancel_appointment' && (
                <div className="space-y-4">
                  <p className="text-sm font-bold text-[#B85252]">
                    لغو نوبت {selectedAppt?.trackingCode || ''}
                  </p>
                  <p className="text-xs text-[#535955] leading-6">
                    با لغو نوبت، ظرفیت این ساعت برای سایر بیماران آزاد می‌شود.
                  </p>
                  <input
                    type="text"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="دلیل لغو (اختیاری)"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm"
                  />
                  <button
                    type="button"
                    disabled={busy || !selectedAppt}
                    onClick={handleMiniCancel}
                    className="w-full min-h-[44px] rounded-xl bg-[#B85252] text-white text-sm font-semibold cursor-pointer"
                  >
                    {busy ? 'در حال لغو...' : 'تأیید نهایی لغو نوبت'}
                  </button>
                </div>
              )}

              {/* 10. ACCOUNT LINK & MANAGEMENT */}
              {screen === 'account' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-2 text-xs">
                    <div className="flex items-center gap-2 font-bold text-[#292D2B]">
                      <ShieldCheck className="w-4 h-4 text-[#557568]" />
                      وضعیت اتصال حساب پیام‌رسان بله
                    </div>
                    <p className="text-[#535955]">
                      شناسه کاربر بله:{' '}
                      <span className="font-mono-code">{authState.baleUser?.baleUserId || '—'}</span>
                    </p>
                    <p className="text-[#535955]">
                      پرونده متصل:{' '}
                      <strong>
                        {authState.linkedPatient
                          ? `${authState.linkedPatient.fullName} (${toPersianDigits(
                              authState.linkedPatient.mobile
                            )})`
                          : 'متصل نشده'}
                      </strong>
                    </p>
                  </div>

                  {authState.linkedPatient ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleUnlink}
                      className="w-full min-h-[44px] rounded-xl border border-[#F3D1D1] text-[#B85252] hover:bg-[#FDF2F2] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Unlink className="w-4 h-4" />
                      قطع اتصال حساب بله (بدون حذف نوبت‌ها)
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setScreen('date')}
                      className="w-full min-h-[44px] rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Link2 className="w-4 h-4" />
                      اتصال هنگام ثبت نوبت جدید
                    </button>
                  )}
                </div>
              )}

              {/* 11. VISIT GUIDE */}
              {screen === 'guide' && (
                <div className="space-y-3 text-xs text-[#535955] leading-7">
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE]">
                    <p className="font-bold text-[#292D2B] mb-1.5 flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-[#557568]" />
                      ضوابط حضور در مطب
                    </p>
                    <p>{doctor.visitInstructions}</p>
                  </div>
                  <div className="p-4 rounded-2xl border border-[#E8E4DE]">
                    <p className="font-bold text-[#292D2B] mb-1">مهلت لغو آنلاین</p>
                    <p>
                      لغو یا جابه‌جایی نوبت تا {toPersianDigits(doctor.cancellationHoursLimit)} ساعت
                      پیش از ساعت ویزیت بدون نیاز به تماس تلفنی امکان‌پذیر است.
                    </p>
                  </div>
                </div>
              )}

              {/* 12. CONTACT & ADDRESS */}
              {screen === 'contact' && (
                <div className="space-y-3 text-xs">
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-2">
                    <p className="font-bold text-[#292D2B] flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-[#557568]" />
                      نشانی مطب
                    </p>
                    <p className="text-[#535955] leading-6">{doctor.clinicAddress}</p>
                  </div>
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-2">
                    <p className="font-bold text-[#292D2B] flex items-center gap-1.5">
                      <Phone className="w-4 h-4 text-[#557568]" />
                      تلفن پذیرش
                    </p>
                    <p className="text-[#292D2B] font-semibold tabular-nums" dir="ltr">
                      {doctor.clinicPhone}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Thumb-Zone Tab Bar (60px height) */}
            <nav
              aria-label="ناوبری مینی‌اپ بله"
              className="h-[60px] border-t border-[#E8E4DE] bg-white grid grid-cols-4 items-center shrink-0"
            >
              {[
                { id: 'home', label: 'خانه', icon: Home },
                { id: 'date', label: 'رزرو نوبت', icon: Calendar },
                { id: 'my_appointments', label: 'نوبت‌ها', icon: Clock },
                { id: 'account', label: 'حساب بله', icon: User },
              ].map((tab) => {
                const Icon = tab.icon;
                const active =
                  screen === tab.id ||
                  (tab.id === 'date' && ['time', 'patient', 'confirm'].includes(screen)) ||
                  (tab.id === 'my_appointments' &&
                    ['appointment_detail', 'cancel_appointment'].includes(screen));
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setErrMsg(null);
                      setSuccessMsg(null);
                      setScreen(tab.id as MiniScreen);
                    }}
                    className={`h-full flex flex-col items-center justify-center gap-1 cursor-pointer ${
                      active ? 'text-[#557568] font-bold' : 'text-[#737873]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="text-[11px]">{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </div>
    </section>
  );
}
