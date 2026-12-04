import {
  ArrowLeft,
  CalendarCheck,
  ChevronDown,
  Clock,
  FileUp,
  Instagram,
  MapPin,
  MessageSquare,
  Phone,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { useState } from 'react';
import { formatJalaliFull, formatToman, toPersianDigits } from '../shared/jalali';
import type { AvailabilityDay, DoctorProfile } from '../shared/types';

const HERO_IMAGE = '/src/assets/images/hero_obgyn_sage_clinic_1796384079667.jpg';
const OFFICE_IMAGE = '/src/assets/images/doctor_office_warm_consultation_1796384082404.jpg';
const STILLLIFE_IMAGE = '/src/assets/images/maternal_care_editorial_stilllife_1796384091401.jpg';

interface HomePageProps {
  doctor: DoctorProfile;
  availability: AvailabilityDay[];
  onStartBooking: (serviceId?: number) => void;
  onOpenConsultation: () => void;
  onOpenTracking: () => void;
  onOpenMiniApp: () => void;
}

const FAQ_ITEMS = [
  {
    q: 'برای مراجعه اول چه مدارکی همراه داشته باشم؟',
    a: 'مدارک و آزمایش‌های قبلی، سونوگرافی‌های اخیر، فهرست داروهای مصرفی و هر گزارش پزشکی مرتبط را همراه بیاورید. در صورت مراجعه برای بررسی ناباروری، همراه داشتن نتایج آزمایش‌های همسر نیز کمک‌کننده است.',
  },
  {
    q: 'آیا نوبت آنلاین بدون حساب پیام‌رسان بله هم ثبت می‌شود؟',
    a: 'بله، کاملاً. اتصال به پیام‌رسان بله اختیاری است و صرفاً برای دریافت پیام تأیید و یادآوری نوبت استفاده می‌شود. در هر دو حالت کد پیگیری اختصاصی شما بلافاصله در سایت نمایش داده می‌شود.',
  },
  {
    q: 'چه زمانی مشاوره آنلاین مناسب است و چه زمانی باید به اورژانس مراجعه کنم؟',
    a: 'مشاوره آنلاین برای پرسش درباره روند مراجعه، ارسال و بررسی آزمایش‌ها، آمادگی پیش از ویزیت یا پیگیری غیراورژانسی طراحی شده است. در صورت بروز درد شدید، خونریزی غیرعادی، کاهش حرکت جنین یا هر علامت اورژانسی، منتظر پاسخ آنلاین نمانید و فوراً با اورژانس ۱۱۵ تماس بگیرید یا به نزدیک‌ترین مرکز درمانی مراجعه کنید.',
  },
  {
    q: 'آیا برای خدمات زیبایی و ترمیمی زنان مشاوره جداگانه لازم است؟',
    a: 'بله، ابتدا یک جلسه مشاوره و ارزیابی شرایط فردی انجام می‌شود و گزینه‌ها و محدودیت‌های واقعی هر روش به‌روشنی توضیح داده می‌شوند. این جلسه تعهدی برای انجام درمان ایجاد نمی‌کند.',
  },
  {
    q: 'چگونه می‌توانم وضعیت نوبت یا مشاوره خود را پیگیری یا زمان آن را تغییر دهم؟',
    a: 'با وارد کردن کد پیگیری (یا شماره همراه) در صفحه «پیگیری درخواست»، وضعیت لحظه‌ای نوبت حضوری یا پاسخ پزشک به مشاوره آنلاین را مشاهده می‌کنید و مطابق ضوابط مطب می‌توانید نوبت را لغو یا جابه‌جا نمایید.',
  },
];

export function HomePage({
  doctor,
  availability,
  onStartBooking,
  onOpenConsultation,
  onOpenTracking,
  onOpenMiniApp,
}: HomePageProps) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [officeImgFailed, setOfficeImgFailed] = useState(false);
  const [stilllifeImgFailed, setStilllifeImgFailed] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const nextAvailableDay = availability.find((d) => d.freeCount > 0);
  const totalFreeSlots = availability.reduce((sum, d) => sum + d.freeCount, 0);

  // Separate primary 4 medical services from the "not sure / need guidance" booking option on landing showcase
  const primaryServices = doctor.services.filter((s) => !s.title.includes('نمی‌دانم'));

  return (
    <div className="space-y-20 sm:space-y-24 pb-24">
      {/* 1. HERO SECTION */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 sm:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-between py-2">
            <div>
              <p className="text-xs sm:text-sm font-medium text-[#557568] mb-3">
                {doctor.fullName} · {doctor.specialty}
              </p>
              <h1 className="text-3xl sm:text-4xl lg:text-[2.65rem] font-extrabold text-[#292D2B] leading-[1.38] mb-5">
                {doctor.slogan || 'با من، مسیر بارداری را با آرامش طی کن'}
              </h1>
              <p className="text-base text-[#535955] leading-8 mb-8 max-w-xl">
                سامانه رسمی مطب {doctor.fullName} در بندرعباس برای دریافت نوبت حضوری بر اساس
                تقویم شمسی، ثبت مشاوره متنی آنلاین با امکان ارسال مدارک و پیگیری شفاف درخواست‌ها.
              </p>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-8">
                <button
                  type="button"
                  onClick={() => onStartBooking()}
                  className="min-h-[48px] px-7 py-3 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <span>دریافت نوبت حضوری</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onOpenConsultation}
                  className="min-h-[48px] px-6 py-3 rounded-xl border border-[#D4E0DA] bg-white hover:bg-[#F1F5F3] text-[#292D2B] text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
                >
                  ثبت مشاوره آنلاین
                </button>
              </div>
            </div>

            {/* Quiet real-data availability status line (zero-pill metadata) */}
            <div className="pt-6 border-t border-[#E8E4DE] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#535955] tabular-nums">
              <span>
                نزدیک‌ترین ظرفیت آزاد:{' '}
                <strong className="text-[#292D2B] font-semibold">
                  {nextAvailableDay
                    ? `${formatJalaliFull(nextAvailableDay.date)} (${toPersianDigits(
                        nextAvailableDay.slots.find((s) => s.bookingStatus === 'available')
                          ?.startTime ?? ''
                      )})`
                    : 'در انتظار انتشار برنامه جدید'}
                </strong>
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-[#C98F9B]">
                ·
              </span>
              <span>
                ظرفیت‌های منتشرشده:{' '}
                <strong className="text-[#456256] font-semibold">
                  {toPersianDigits(totalFreeSlots)} نوبت آزاد
                </strong>
              </span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-72 sm:h-96 lg:h-full min-h-[360px] rounded-2xl overflow-hidden bg-[#F4EFE7] border border-[#E8E4DE]">
              {!heroImgFailed ? (
                <img
                  src={HERO_IMAGE}
                  alt="فضای آرام و مدرن مطب تخصصی زنان و زایمان دکتر زینب چائی‌پز"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#F4EFE7] to-[#E8E4DE]">
                  <CalendarCheck className="w-12 h-12 text-[#557568] mb-3" />
                  <p className="text-sm font-semibold text-[#292D2B]">{doctor.clinicName}</p>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#1E2421]/80 via-[#1E2421]/35 to-transparent p-5 sm:p-6 text-white">
                <p className="text-xs text-white/85 mb-1">
                  مراقبت تخصصی زنان، بارداری، زایمان و نازایی — بندرعباس
                </p>
                <p className="text-sm font-semibold">
                  نوبت‌گیری آرام و شفاف با کد پیگیری اختصاصی و پشتیبانی پیام‌رسان بله
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Full-width 4-column clinic value strip below hero split */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-8">
          <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5">
            <p className="text-xs text-[#737873] mb-1.5">تقویم رسمی شمسی</p>
            <p className="text-sm font-bold text-[#292D2B]">ظرفیت‌های تأییدشده پزشک</p>
            <p className="text-xs text-[#535955] mt-1 leading-5">
              نمایش لحظه‌ای ساعت‌های آزاد بدون تداخل رزرو
            </p>
          </div>
          <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5">
            <p className="text-xs text-[#737873] mb-1.5">مشاوره متنی آنلاین</p>
            <p className="text-sm font-bold text-[#292D2B]">ارسال امن آزمایش و مدارک</p>
            <p className="text-xs text-[#535955] mt-1 leading-5">
              گفت‌وگوی اختصاصی با کد پیگیری و دسترسی محرمانه
            </p>
          </div>
          <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5">
            <p className="text-xs text-[#737873] mb-1.5">اطلاع‌رسانی اختیاری</p>
            <p className="text-sm font-bold text-[#292D2B]">یکپارچه با پیام‌رسان بله</p>
            <p className="text-xs text-[#535955] mt-1 leading-5">
              دریافت یادآوری نوبت و پاسخ مشاوره در بله یا مستقیم در سایت
            </p>
          </div>
          <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5">
            <p className="text-xs text-[#737873] mb-1.5">حفظ حریم خصوصی</p>
            <p className="text-sm font-bold text-[#292D2B]">دریافت حداقل اطلاعات ضروری</p>
            <p className="text-xs text-[#535955] mt-1 leading-5">
              امکان پیگیری، جابه‌جایی یا لغو تا {toPersianDigits(doctor.cancellationHoursLimit)} ساعت پیش از ویزیت
            </p>
          </div>
        </div>
      </section>

      {/* 2. DOCTOR PROFILE & APPROACH */}
      <section id="doctor" className="max-w-6xl mx-auto px-4 sm:px-6 scroll-mt-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 grid grid-cols-2 gap-4">
            <div className="rounded-2xl overflow-hidden border border-[#E8E4DE] bg-[#F4EFE7] h-64 lg:h-full">
              {!stilllifeImgFailed ? (
                <img
                  src={STILLLIFE_IMAGE}
                  alt="فضای آرامش‌بخش مراقبت‌های سلامت زنان و بارداری"
                  referrerPolicy="no-referrer"
                  onError={() => setStilllifeImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[#557568]">
                  <ShieldCheck className="w-10 h-10" />
                </div>
              )}
            </div>
            <div className="rounded-2xl overflow-hidden border border-[#E8E4DE] bg-[#F4EFE7] h-64 lg:h-full">
              {!officeImgFailed ? (
                <img
                  src={OFFICE_IMAGE}
                  alt="اتاق مشاوره و ویزیت مطب دکتر زینب چائی‌پز"
                  referrerPolicy="no-referrer"
                  onError={() => setOfficeImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[#557568]">
                  <Clock className="w-10 h-10" />
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <p className="text-xs font-medium text-[#8C4E5B] mb-2">معرفی پزشک و رویکرد درمانی</p>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#292D2B] mb-2">
                {doctor.fullName}
              </h2>
              <p className="text-sm font-medium text-[#557568] mb-4">
                {doctor.specialty} · بندرعباس
              </p>
              <p className="text-sm sm:text-[15px] text-[#535955] leading-8 mb-6">{doctor.bio}</p>

              {/* 3 Care Pillars extracted from live site */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5 border-t border-[#E8E4DE]">
                <div>
                  <h3 className="text-sm font-bold text-[#292D2B] mb-1">گوش دادن، پیش از هر چیز</h3>
                  <p className="text-xs text-[#535955] leading-6">
                    شرح دقیق سابقه و دغدغه‌های شما پایه انتخاب مسیر درست است.
                  </p>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#292D2B] mb-1">توضیح روشن گزینه‌ها</h3>
                  <p className="text-xs text-[#535955] leading-6">
                    مزایا و محدودیت‌های هر مسیر شفاف بیان می‌شود تا تصمیم آگاهانه بگیرید.
                  </p>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#292D2B] mb-1">پیگیری تا پایان مسیر</h3>
                  <p className="text-xs text-[#535955] leading-6">
                    تمام درخواست‌ها با کد پیگیری ثبت می‌شوند تا وضعیت پرونده روشن باشد.
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-[#E8E4DE] flex flex-wrap items-center justify-between gap-3 text-xs text-[#737873]">
              <span>
                شماره نظام پزشکی:{' '}
                <strong className="text-[#292D2B] font-medium">{doctor.medicalCouncilCode}</strong>
              </span>
              <span>تصمیم درمانی تنها پس از ارزیابی وضعیت فرد در جلسه ویزیت گرفته می‌شود.</span>
            </div>
          </div>
        </div>
      </section>

      {/* 3. MEDICAL SERVICES SECTION */}
      <section id="services" className="max-w-6xl mx-auto px-4 sm:px-6 scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-xs font-medium text-[#557568] mb-2">حوزه‌های فعالیت مطب</p>
            <h2 className="text-2xl sm:text-3xl font-bold text-[#292D2B]">
              خدمات تخصصی زنان، زایمان و نازایی
            </h2>
          </div>
          <p className="text-sm text-[#535955] max-w-md leading-7">
            اگر مطمئن نیستید کدام خدمت مناسب شرایط شماست، در فرم نوبت‌دهی گزینه «نمی‌دانم / نیاز به
            راهنمایی» را انتخاب کنید.
          </p>
        </div>

        <div className="bg-white border border-[#E8E4DE] rounded-2xl divide-y divide-[#E8E4DE]">
          {primaryServices.map((service, idx) => (
            <div
              key={service.id}
              className="p-5 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-5 hover:bg-[#FAF7F2]/60 transition-colors"
            >
              <div className="flex items-start gap-4 sm:gap-6">
                <span className="text-sm font-bold text-[#8C4E5B] tabular-nums pt-1 shrink-0">
                  {toPersianDigits(String(idx + 1).padStart(2, '0'))}.
                </span>
                <div>
                  <h3 className="text-lg font-bold text-[#292D2B] mb-1.5">{service.title}</h3>
                  <p className="text-sm text-[#535955] leading-7 max-w-2xl">
                    {service.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-[#737873] tabular-nums">
                    <span>مدت استاندارد جلسه: {toPersianDigits(service.durationMinutes)} دقیقه</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      تعرفه:{' '}
                      {service.feeToman > 0
                        ? formatToman(service.feeToman)
                        : 'اعلام توسط مطب (بدون پرداخت در مرحله درخواست)'}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStartBooking(service.id)}
                className="min-h-[44px] px-5 py-2.5 rounded-xl border border-[#557568] text-[#456256] hover:bg-[#557568] hover:text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                درخواست نوبت
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* 4. 3-STEP VISIT TIMELINE + BOOKING CTA */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-10">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <p className="text-xs font-medium text-[#557568] mb-2">مسیر ساده نوبت‌گیری</p>
              <h2 className="text-2xl font-bold text-[#292D2B]">سه قدم آرام تا ثبت نوبت</h2>
            </div>
            <button
              type="button"
              onClick={() => onStartBooking()}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors whitespace-nowrap self-start sm:self-auto cursor-pointer"
            >
              شروع دریافت نوبت
            </button>
          </div>

          <ol className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                step: '۰۱',
                title: 'انتخاب خدمت و زمان از تقویم شمسی',
                desc: 'نوع مراجعه را مشخص کنید و از میان روزها و ساعت‌های تأییدشده پزشک، زمان مناسب خود را برگزینید.',
              },
              {
                step: '۰۲',
                title: 'ثبت مشخصات ضروری تماس',
                desc: 'تنها نام و شماره همراه برای هماهنگی مطب ثبت می‌شود و ساعت انتخابی تا ۱۰ دقیقه برای شما نگه داشته می‌شود.',
              },
              {
                step: '۰۳',
                title: 'دریافت کد پیگیری و یادآوری بله',
                desc: 'کد پیگیری و رسید قابل چاپ دریافت می‌کنید و در صورت تمایل یادآوری‌ها را در پیام‌رسان بله می‌گیرید.',
              },
            ].map((item) => (
              <li
                key={item.step}
                className="p-5 rounded-2xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-3"
              >
                <span className="inline-flex w-9 h-9 rounded-xl bg-[#F1F5F3] border border-[#D4E0DA] text-[#456256] text-xs font-bold items-center justify-center tabular-nums">
                  {item.step}
                </span>
                <h3 className="text-base font-bold text-[#292D2B]">{item.title}</h3>
                <p className="text-xs sm:text-sm text-[#535955] leading-7">{item.desc}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 5. ONLINE CONSULTATION & BALE MINI APP SPLIT */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 bg-[#F1F5F3] border border-[#D4E0DA] rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <p className="text-xs font-medium text-[#456256] mb-2">مشاوره آنلاین متنی و ارسال مدارک</p>
              <h2 className="text-2xl font-bold text-[#292D2B] mb-3">
                سؤالتان را با آرامش بنویسید و مدارک را ارسال کنید
              </h2>
              <p className="text-sm text-[#535955] leading-8 mb-5">
                اگر پیش از مراجعه حضوری پرسشی درباره روند ویزیت، آماده‌سازی آزمایش یا پیگیری نتایج
                دارید، می‌توانید درخواست مشاوره ثبت کنید، فایل آزمایش یا سونوگرافی خود را امن پیوست
                نمایید و پاسخ پزشک را با کد پیگیری مشاهده کنید.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-[#292D2B]">
                <div className="flex items-center gap-2.5 bg-white/80 border border-[#D4E0DA] rounded-xl p-3.5">
                  <FileUp className="w-4 h-4 text-[#557568] shrink-0" />
                  <span>ارسال امن تصاویر و PDF آزمایش‌ها</span>
                </div>
                <div className="flex items-center gap-2.5 bg-white/80 border border-[#D4E0DA] rounded-xl p-3.5">
                  <ShieldCheck className="w-4 h-4 text-[#557568] shrink-0" />
                  <span>دسترسی محرمانه صرفاً برای پزشک و مطب</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenConsultation}
                className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
              >
                ثبت درخواست مشاوره آنلاین
              </button>
              <button
                type="button"
                onClick={onOpenTracking}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-white border border-[#D4E0DA] hover:bg-[#FAF7F2] text-[#292D2B] text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                پیگیری وضعیت درخواست
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#292D2B] text-white rounded-2xl p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div>
              <div className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center mb-5">
                <Smartphone className="w-5 h-5 text-[#D4E0DA]" />
              </div>
              <h2 className="text-xl font-bold mb-3">مینی‌اپ و ربات پیام‌رسان بله</h2>
              <p className="text-sm text-[#D6DBD8] leading-7 mb-5">
                کاربران پیام‌رسان بله می‌توانند از طریق مینی‌اپ مطب نوبت بگیرند، کد پیگیری خود را
                به بازوی <span className="font-mono-code text-white">@{doctor.baleBotUsername}</span>{' '}
                متصل کنند و پیام یادآوری نوبت یا ثبت پاسخ مشاوره را دریافت نمایند.
              </p>
              <p className="text-xs text-[#B3BCB7] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#C98F9B] shrink-0" />
                <span>اتصال به بله کاملاً اختیاری است و هر زمان قابل قطع‌کردن می‌باشد.</span>
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenMiniApp}
              className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-white text-[#292D2B] hover:bg-[#FAF7F2] text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              باز کردن مینی‌اپ بله
            </button>
          </div>
        </div>
      </section>

      {/* 6. FAQ ACCORDION */}
      <section id="faq" className="max-w-4xl mx-auto px-4 sm:px-6 scroll-mt-24">
        <div className="text-center mb-8">
          <p className="text-xs font-medium text-[#8C4E5B] mb-2">پرسش‌های پرتکرار مراجعه‌کنندگان</p>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#292D2B]">
            پاسخ روشن به چند سؤال رایج
          </h2>
        </div>

        <div className="bg-white border border-[#E8E4DE] rounded-2xl divide-y divide-[#E8E4DE]">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full min-h-[56px] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 text-right hover:bg-[#FAF7F2]/60 transition-colors cursor-pointer"
                >
                  <span className="text-sm sm:text-base font-bold text-[#292D2B]">{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#557568] shrink-0 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 sm:px-6 pb-5 text-sm text-[#535955] leading-8">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 7. CLINIC INFO & CONTACT SECTION */}
      <section id="contact" className="max-w-6xl mx-auto px-4 sm:px-6 scroll-mt-24">
        <div className="bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E8E4DE]">
            <div>
              <p className="text-xs font-medium text-[#557568] mb-1.5">اطلاعات و راه‌های ارتباط با مطب</p>
              <h2 className="text-2xl font-bold text-[#292D2B]">تماس و نشانی {doctor.clinicName}</h2>
            </div>
            <p className="text-xs text-[#8C4E5B] font-medium">
              در شرایط اورژانسی با اورژانس ۱۱۵ تماس بگیرید یا به نزدیک‌ترین مرکز درمانی مراجعه کنید.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-6 text-sm">
            <div className="space-y-1.5">
              <p className="text-xs text-[#737873] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#557568]" />
                نشانی مطب
              </p>
              <p className="font-semibold text-[#292D2B] leading-6">{doctor.clinicAddress}</p>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-[#737873] flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[#557568]" />
                تلفن هماهنگی پذیرش
              </p>
              <p className="font-semibold text-[#292D2B] tabular-nums">{doctor.clinicPhone}</p>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-[#737873] flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[#557568]" />
                ربات پیام‌رسان بله
              </p>
              <a
                href={`https://ble.ir/${doctor.baleBotUsername}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-code font-semibold text-[#456256] hover:underline inline-block"
              >
                ble.ir/{doctor.baleBotUsername}
              </a>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-[#737873] flex items-center gap-1.5">
                <Instagram className="w-3.5 h-3.5 text-[#8C4E5B]" />
                صفحه رسمی اینستاگرام
              </p>
              <a
                href={`https://www.instagram.com/${doctor.instagramHandle}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-code font-semibold text-[#292D2B] hover:text-[#557568] hover:underline inline-block"
              >
                @{doctor.instagramHandle}
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
