import {
  AlertTriangle,
  CalendarX,
  CheckCircle2,
  Clock,
  CreditCard,
  MessageSquareOff,
  RefreshCw,
  SearchX,
  WifiOff,
} from 'lucide-react';

export type StatusScreenVariant =
  | 'not_found'
  | 'network_error'
  | 'slot_full'
  | 'booking_success'
  | 'payment_failed'
  | 'session_expired'
  | 'bale_error';

interface StatusViewProps {
  variant: StatusScreenVariant;
  title?: string;
  description?: string;
  primaryLabel?: string;
  onPrimaryAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
}

const PRESETS: Record<
  StatusScreenVariant,
  {
    title: string;
    description: string;
    tone: 'neutral' | 'success' | 'warning' | 'danger';
    icon: typeof AlertTriangle;
  }
> = {
  not_found: {
    title: 'صفحه مورد نظر یافت نشد (۴۰۴)',
    description:
      'نشانی واردشده در سامانه وجود ندارد یا جابه‌جا شده است. می‌توانید به صفحه اصلی یا بخش دریافت نوبت بازگردید.',
    tone: 'neutral',
    icon: SearchX,
  },
  network_error: {
    title: 'اختلال موقت در ارتباط با سرور',
    description:
      'پاسخی از سرور سامانه دریافت نشد. درخواست شما بدون تأیید سرور ثبت نخواهد شد؛ لطفاً اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.',
    tone: 'danger',
    icon: WifiOff,
  },
  slot_full: {
    title: 'ظرفیت ساعت انتخاب‌شده تکمیل شد',
    description:
      'لحظاتی پیش این ساعت توسط مراجعه‌کننده دیگری انتخاب شد. لطفاً ساعت آزاد دیگری از تقویم شمسی انتخاب کنید.',
    tone: 'warning',
    icon: CalendarX,
  },
  booking_success: {
    title: 'درخواست نوبت شما با موفقیت ثبت شد',
    description:
      'اطلاعات نوبت و کد پیگیری در سامانه ذخیره شد. هر زمان می‌توانید از بخش «پیگیری درخواست» وضعیت آن را مشاهده کنید.',
    tone: 'success',
    icon: CheckCircle2,
  },
  payment_failed: {
    title: 'پرداخت آنلاین ناموفق بود',
    description:
      'تراکنش پرداخت تأیید نشد و ظرفیت موقت آزاد گردید. در صورت کسر مبلغ از حساب، وجه مطابق مقررات بانکی به حساب شما بازمی‌گردد.',
    tone: 'danger',
    icon: CreditCard,
  },
  session_expired: {
    title: 'مهلت نگهداری موقت ساعت به پایان رسید',
    description:
      'به‌منظور حفظ عدالت ظرفیت و امنیت اطلاعات، مهلت رزرو موقت به پایان رسید. لطفاً مجدداً ساعت مورد نظر را انتخاب کنید.',
    tone: 'warning',
    icon: Clock,
  },
  bale_error: {
    title: 'خطا در اتصال به پیام‌رسان بله',
    description:
      'در حال حاضر امکان برقراری اتصال با بازوی بله وجود ندارد. نگران نباشید؛ می‌توانید ثبت نوبت خود را به‌طور کامل بدون بله ادامه دهید و کد پیگیری دریافت کنید.',
    tone: 'warning',
    icon: MessageSquareOff,
  },
};

export function StatusView({
  variant,
  title,
  description,
  primaryLabel,
  onPrimaryAction,
  secondaryLabel,
  onSecondaryAction,
}: StatusViewProps) {
  const preset = PRESETS[variant];
  const Icon = preset.icon;

  const toneStyles = {
    neutral: 'bg-[#F4EFE7] text-[#535955]',
    success: 'bg-[#EEF7F3] text-[#43866B]',
    warning: 'bg-[#FCF6EA] text-[#B57F2D]',
    danger: 'bg-[#FDF2F2] text-[#B85252]',
  }[preset.tone];

  return (
    <section className="max-w-xl mx-auto my-12 px-4">
      <div className="bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-10 text-center">
        <div
          className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center mb-5 ${toneStyles}`}
        >
          <Icon className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-[#292D2B] mb-3">{title || preset.title}</h2>
        <p className="text-sm sm:text-base text-[#535955] leading-7 mb-7">
          {description || preset.description}
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          {onPrimaryAction && (
            <button
              type="button"
              onClick={onPrimaryAction}
              className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors whitespace-nowrap inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {variant === 'network_error' && <RefreshCw className="w-4 h-4" />}
              {primaryLabel || 'بازگشت و تلاش مجدد'}
            </button>
          )}
          {onSecondaryAction && secondaryLabel && (
            <button
              type="button"
              onClick={onSecondaryAction}
              className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded-xl border border-[#E8E4DE] bg-white hover:bg-[#F4EFE7] text-[#292D2B] text-sm font-medium transition-colors whitespace-nowrap cursor-pointer"
            >
              {secondaryLabel}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
