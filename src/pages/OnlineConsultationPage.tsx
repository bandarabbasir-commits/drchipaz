import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  FileUp,
  Printer,
  Search,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { normalizeIranMobile, toPersianDigits } from '../shared/jalali';
import type { ConsultationRecord, ConsultationStatus, DoctorProfile } from '../shared/types';

interface OnlineConsultationPageProps {
  doctor: DoctorProfile;
  initialTrackingCode?: string;
  onGoToBooking: () => void;
}

const CONSULTATION_TOPICS = [
  'بارداری و مراقبت‌های دوران بارداری',
  'زنان و مراقبت‌های تخصصی',
  'نازایی و درمان ناباروری',
  'زیبایی و ترمیمی زنان',
  'بررسی آزمایش‌ها و سونوگرافی',
  'سایر / نیاز به راهنمایی',
];

export const CONSULTATION_STATUS_META: Record<
  ConsultationStatus,
  { label: string; bg: string; text: string; border: string }
> = {
  submitted: {
    label: 'ثبت‌شده',
    bg: 'bg-[#F1F5F3]',
    text: 'text-[#456256]',
    border: 'border-[#D4E0DA]',
  },
  under_review: {
    label: 'در حال بررسی پزشک',
    bg: 'bg-[#FCF6EA]',
    text: 'text-[#9A6A1E]',
    border: 'border-[#ECD7AF]',
  },
  needs_info: {
    label: 'نیاز به تکمیل مدارک',
    bg: 'bg-[#FCF4F6]',
    text: 'text-[#8C4E5B]',
    border: 'border-[#E9CBD1]',
  },
  answered: {
    label: 'پاسخ داده‌شده',
    bg: 'bg-[#EEF7F3]',
    text: 'text-[#2F6B52]',
    border: 'border-[#BFE0D1]',
  },
  closed: {
    label: 'بسته‌شده',
    bg: 'bg-[#F4EFE7]',
    text: 'text-[#535955]',
    border: 'border-[#E8E4DE]',
  },
};

interface PendingFile {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  contentBase64: string;
}

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_FILE_SIZE = 5 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('خطا در خواندن فایل انتخاب‌شده.'));
    reader.readAsDataURL(file);
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits(Math.round(bytes / 1024))} کیلوبایت`;
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(1))} مگابایت`;
}

export function OnlineConsultationPage({
  doctor,
  initialTrackingCode,
  onGoToBooking,
}: OnlineConsultationPageProps) {
  const [mode, setMode] = useState<'create' | 'track'>(initialTrackingCode ? 'track' : 'create');

  // Create form state
  const [topic, setTopic] = useState(CONSULTATION_TOPICS[0]);
  const [description, setDescription] = useState('');
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [emergencyAck, setEmergencyAck] = useState(false);
  const [baleNotify, setBaleNotify] = useState(true);
  const [attachments, setAttachments] = useState<PendingFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [createdRecord, setCreatedRecord] = useState<ConsultationRecord | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Track & Conversation state
  const [trackCode, setTrackCode] = useState(initialTrackingCode || '');
  const [trackMobile, setTrackMobile] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [activeConsultation, setActiveConsultation] = useState<ConsultationRecord | null>(null);
  const [followUpText, setFollowUpText] = useState('');
  const [followUpFiles, setFollowUpFiles] = useState<PendingFile[]>([]);
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [followUpMsg, setFollowUpMsg] = useState<string | null>(null);

  useEffect(() => {
    if (initialTrackingCode) {
      setMode('track');
      setTrackCode(initialTrackingCode);
    }
  }, [initialTrackingCode]);

  const handleSelectFiles = async (
    fileList: FileList | null,
    target: 'create' | 'followup'
  ) => {
    if (!fileList || fileList.length === 0) return;
    setFileError(null);
    const current = target === 'create' ? attachments : followUpFiles;
    const setter = target === 'create' ? setAttachments : setFollowUpFiles;

    if (current.length + fileList.length > 3) {
      setFileError('حداکثر ۳ مدرک پزشکی در هر ارسال می‌توانید پیوست کنید.');
      return;
    }

    const nextItems: PendingFile[] = [];
    for (const f of Array.from(fileList)) {
      if (!ALLOWED_TYPES.includes(f.type)) {
        setFileError('فقط فرمت‌های JPG، PNG، WebP و PDF مجاز هستند.');
        return;
      }
      if (f.size > MAX_FILE_SIZE) {
        setFileError(`حجم فایل «${f.name}» بیش از ۵ مگابایت است.`);
        return;
      }
      const b64 = await readFileAsBase64(f);
      nextItems.push({
        filename: f.name,
        mimeType: f.type,
        sizeBytes: f.size,
        contentBase64: b64,
      });
    }
    setter([...current, ...nextItems]);
  };

  const validateCreateForm = (): boolean => {
    const errors: Record<string, string> = {};
    if (!topic) errors.topic = 'موضوع مشاوره را انتخاب کنید.';
    if (description.trim().length < 20) {
      errors.description = 'توضیح درخواست باید حداقل ۲۰ نویسه باشد.';
    }
    if (fullName.trim().length < 3) {
      errors.fullName = 'نام و نام خانوادگی کامل را وارد کنید.';
    }
    if (!normalizeIranMobile(mobile)) {
      errors.mobile = 'شماره موبایل معتبر وارد کنید (مثال: ۰۹۱۲۳۴۵۶۷۸۹).';
    }
    if (!emergencyAck) {
      errors.emergencyAck = 'پذیرش این نکته برای ثبت مشاوره آنلاین الزامی است.';
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmitConsultation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!validateCreateForm()) return;

    setSubmitting(true);
    setFormErrors({});
    try {
      const record = await api.createConsultation({
        fullName: fullName.trim(),
        mobile,
        topic,
        description: description.trim(),
        emergencyAck,
        baleConsentRequested: baleNotify,
        attachments: attachments.map((a) => ({
          filename: a.filename,
          mimeType: a.mimeType,
          contentBase64: a.contentBase64,
        })),
      });
      setCreatedRecord(record);
      setTrackCode(record.trackingCode);
      setTrackMobile(record.patientMobile);
    } catch (err) {
      setFormErrors({
        general: err instanceof ApiError ? err.message : 'خطا در ثبت درخواست مشاوره.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (codeVal: string, mobileVal: string) => {
    setTrackError(null);
    setFollowUpMsg(null);
    if (!codeVal.trim() || !normalizeIranMobile(mobileVal)) {
      setTrackError('برای حفظ محرمانگی، کد پیگیری و شماره همراه ثبت‌شده را وارد کنید.');
      return;
    }
    setTrackLoading(true);
    try {
      const rec = await api.lookupConsultation({
        trackingCode: codeVal.trim(),
        mobile: mobileVal,
      });
      setActiveConsultation(rec);
    } catch (err) {
      setActiveConsultation(null);
      setTrackError(err instanceof ApiError ? err.message : 'درخواست مشاوره‌ای یافت نشد.');
    } finally {
      setTrackLoading(false);
    }
  };

  const handleSendFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConsultation || followUpBusy) return;
    if (followUpText.trim().length < 5 && followUpFiles.length === 0) {
      setTrackError('متن پیام یا مدرک جدید را وارد کنید.');
      return;
    }
    setFollowUpBusy(true);
    setTrackError(null);
    setFollowUpMsg(null);
    try {
      const updated = await api.addConsultationMessage(activeConsultation.trackingCode, {
        mobile: activeConsultation.patientMobile,
        body: followUpText.trim(),
        attachments: followUpFiles.map((f) => ({
          filename: f.filename,
          mimeType: f.mimeType,
          contentBase64: f.contentBase64,
        })),
      });
      setActiveConsultation(updated);
      setFollowUpText('');
      setFollowUpFiles([]);
      setFollowUpMsg('پیام و مدارک تکمیلی شما با موفقیت در پرونده ثبت شد.');
    } catch (err) {
      setTrackError(err instanceof ApiError ? err.message : 'خطا در ارسال پیام تکمیلی.');
    } finally {
      setFollowUpBusy(false);
    }
  };

  const handleDownloadAttachment = async (
    code: string,
    attachmentId: number,
    originalName: string,
    patientMobile: string
  ) => {
    try {
      const blob = await api.downloadConsultationAttachment(code, attachmentId, {
        mobile: patientMobile,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = originalName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setTrackError(err instanceof ApiError ? err.message : 'امکان دریافت مدرک وجود ندارد.');
    }
  };

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 2000);
  };

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-10 pb-24 space-y-8">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#557568] mb-1.5">
            {doctor.fullName} · {doctor.specialty}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#292D2B]">مشاوره آنلاین پزشکی</h1>
          <p className="text-sm text-[#535955] mt-1">
            ثبت پرسش غیراورژانسی، ارسال امن مدارک و آزمایش‌ها و دریافت پاسخ مستقیم پزشک
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F4EFE7] border border-[#E8E4DE] rounded-xl self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setMode('create')}
            className={`min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'create'
                ? 'bg-white text-[#292D2B] shadow-sm'
                : 'text-[#535955] hover:text-[#292D2B]'
            }`}
          >
            ثبت درخواست جدید
          </button>
          <button
            type="button"
            onClick={() => setMode('track')}
            className={`min-h-[40px] px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'track'
                ? 'bg-white text-[#292D2B] shadow-sm'
                : 'text-[#535955] hover:text-[#292D2B]'
            }`}
          >
            پیگیری و پاسخ پزشک
          </button>
        </div>
      </div>

      {/* CREATE MODE */}
      {mode === 'create' && !createdRecord && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSubmitConsultation}
            noValidate
            className="lg:col-span-8 bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6"
          >
            {formErrors.general && (
              <div className="p-4 rounded-xl bg-[#FDF2F2] border border-[#EBCACA] text-sm text-[#B85252]">
                {formErrors.general}
              </div>
            )}

            {/* Topic Selector */}
            <div>
              <p className="text-sm font-bold text-[#292D2B] mb-3">
                ۱. موضوع مشاوره را انتخاب کنید <span className="text-[#B85252]">*</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {CONSULTATION_TOPICS.map((item) => {
                  const selected = topic === item;
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setTopic(item)}
                      className={`min-h-[46px] px-4 py-3 rounded-xl border text-right text-sm transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#F1F5F3] border-[#557568] text-[#292D2B] font-bold'
                          : 'bg-white border-[#E8E4DE] text-[#535955] hover:bg-[#FAF7F2]'
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
              {formErrors.topic && <p className="text-xs text-[#B85252] mt-1.5">{formErrors.topic}</p>}
            </div>

            {/* Message Description */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label htmlFor="consult-desc" className="text-sm font-bold text-[#292D2B]">
                  ۲. شرح پرسش یا وضعیت <span className="text-[#B85252]">*</span>
                </label>
                <span className="text-xs text-[#737873] tabular-nums">
                  {toPersianDigits(description.length)} / {toPersianDigits(1500)}
                </span>
              </div>
              <textarea
                id="consult-desc"
                rows={4}
                maxLength={1500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="پرسش، سابقه مرتبط یا توضیح درباره آزمایش و سونوگرافی خود را بنویسید (حداقل ۲۰ نویسه)..."
                className="w-full px-4 py-3 rounded-xl border border-[#D8D3CB] bg-white text-sm text-[#292D2B] leading-7 focus:border-[#557568] focus:ring-2 focus:ring-[#557568]/15"
              />
              {formErrors.description && (
                <p className="text-xs text-[#B85252] mt-1.5">{formErrors.description}</p>
              )}
            </div>

            {/* Medical Document Uploader */}
            <div>
              <label className="block text-sm font-bold text-[#292D2B] mb-2">
                ۳. ارسال مدارک پزشکی، آزمایش یا سونوگرافی (اختیاری)
              </label>
              <div className="p-4 rounded-xl bg-[#FAF7F2] border border-dashed border-[#C7C1B7] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#F1F5F3] text-[#557568] flex items-center justify-center shrink-0">
                      <FileUp className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs sm:text-sm font-semibold text-[#292D2B]">
                        انتخاب تصویر یا فایل PDF مدارک
                      </p>
                      <p className="text-xs text-[#737873]">
                        حداکثر ۳ فایل (JPG, PNG, WebP, PDF) · حداکثر ۵ مگابایت برای هر فایل
                      </p>
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    id="consult-file-input"
                    type="file"
                    multiple
                    accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                    onChange={(e) => {
                      handleSelectFiles(e.target.files, 'create');
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-white border border-[#557568] text-[#456256] hover:bg-[#557568] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    انتخاب فایل مدرک
                  </button>
                </div>

                {fileError && (
                  <p className="text-xs text-[#B85252] bg-[#FDF2F2] p-2.5 rounded-lg">{fileError}</p>
                )}

                {attachments.length > 0 && (
                  <ul className="space-y-2 pt-2 border-t border-[#E8E4DE]">
                    {attachments.map((att, idx) => (
                      <li
                        key={`${att.filename}-${idx}`}
                        className="flex items-center justify-between gap-3 bg-white border border-[#E8E4DE] rounded-xl px-3.5 py-2.5 text-xs"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <FileText className="w-4 h-4 text-[#557568] shrink-0" />
                          <span className="font-medium text-[#292D2B] truncate">{att.filename}</span>
                          <span className="text-[#737873] shrink-0 tabular-nums">
                            ({formatFileSize(att.sizeBytes)})
                          </span>
                        </span>
                        <button
                          type="button"
                          aria-label={`حذف فایل ${att.filename}`}
                          onClick={() =>
                            setAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#B85252] hover:bg-[#FDF2F2] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Patient Contact Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="consult-name" className="block text-sm font-bold text-[#292D2B] mb-2">
                  نام و نام خانوادگی <span className="text-[#B85252]">*</span>
                </label>
                <input
                  id="consult-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="مثال: نیلوفر احمدی"
                  className="w-full min-h-[46px] px-4 rounded-xl border border-[#D8D3CB] bg-white text-sm text-[#292D2B] focus:border-[#557568] focus:ring-2 focus:ring-[#557568]/15"
                />
                {formErrors.fullName && (
                  <p className="text-xs text-[#B85252] mt-1.5">{formErrors.fullName}</p>
                )}
              </div>
              <div>
                <label htmlFor="consult-mobile" className="block text-sm font-bold text-[#292D2B] mb-2">
                  شماره موبایل <span className="text-[#B85252]">*</span>
                </label>
                <input
                  id="consult-mobile"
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

            {/* Acknowledgements */}
            <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE] space-y-3 text-xs text-[#292D2B]">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={emergencyAck}
                  onChange={(e) => setEmergencyAck(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#557568]"
                />
                <span className="leading-6">
                  می‌دانم مشاوره متنی آنلاین جایگزین معاینه حضوری نیست و در موارد اورژانسی باید
                  مستقیماً به مرکز درمانی مراجعه کنم.
                </span>
              </label>
              {formErrors.emergencyAck && (
                <p className="text-xs text-[#B85252]">{formErrors.emergencyAck}</p>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={baleNotify}
                  onChange={(e) => setBaleNotify(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#557568]"
                />
                <span className="leading-6 text-[#535955]">
                  در صورت اتصال حساب بله، اطلاع‌رسانی ثبت پاسخ پزشک از طریق بازوی بله ارسال شود
                  (متن پرونده پزشکی در پیام‌رسان منتشر نمی‌شود).
                </span>
              </label>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
              <p className="text-xs text-[#737873]">
                کد پیگیری محرمانه بلافاصله پس از ثبت نمایش داده می‌شود.
              </p>
              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-[#557568] hover:bg-[#456256] disabled:bg-[#B8C4BE] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Send className="w-4 h-4" />
                {submitting ? 'در حال ثبت و ارسال امن مدارک...' : 'ثبت درخواست مشاوره آنلاین'}
              </button>
            </div>
          </form>

          {/* Guidance Sidebar */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#292D2B]">چه زمانی مشاوره آنلاین مناسب است؟</h2>
              <p className="text-xs text-[#535955] leading-6">
                پرسش درباره روند مراجعه، ارسال و تفسیر اولیه آزمایش‌ها، پیگیری نتیجه یا هماهنگی
                پیش از ویزیت — مواردی که نیاز به معاینه فوری ندارند.
              </p>
            </div>

            <div className="bg-[#FCF4F6] border border-[#E9CBD1] rounded-2xl p-5 space-y-2.5">
              <h2 className="text-sm font-bold text-[#8C4E5B] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                هشدار موارد اورژانسی
              </h2>
              <p className="text-xs text-[#6B3B45] leading-6">
                در صورت درد شدید، خونریزی غیرعادی، کاهش حرکت جنین یا هر علامت نگران‌کننده منتظر
                پاسخ آنلاین نمانید و فوراً با ۱۱۵ تماس بگیرید یا به اورژانس مراجعه کنید.
              </p>
            </div>

            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#292D2B] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#557568]" />
                حفظ محرمانگی مدارک
              </h2>
              <p className="text-xs text-[#535955] leading-6">
                فایل‌ها و توضیحات شما تنها برای پزشک و افراد مجاز مطب قابل مشاهده است و دریافت مجدد
                آن‌ها صرفاً با کد پیگیری و شماره موبایل ثبت‌شده امکان‌پذیر است.
              </p>
              <button
                type="button"
                onClick={onGoToBooking}
                className="w-full min-h-[42px] px-4 rounded-xl border border-[#D4E0DA] bg-[#F1F5F3] hover:bg-[#E4ECE8] text-[#456256] text-xs font-semibold transition-colors cursor-pointer"
              >
                نیاز به معاینه حضوری دارید؟ دریافت نوبت
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* CREATED RECEIPT */}
      {mode === 'create' && createdRecord && (
        <div className="max-w-2xl mx-auto bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6 print-receipt">
          <div className="text-center pb-5 border-b border-[#E8E4DE]">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#EEF7F3] text-[#43866B] flex items-center justify-center mb-3">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#292D2B] mb-1.5">
              درخواست مشاوره آنلاین ثبت شد
            </h2>
            <p className="text-xs sm:text-sm text-[#535955]">
              کد پیگیری زیر را نزد خود نگه دارید؛ پاسخ پزشک در همین پرونده ثبت می‌شود.
            </p>

            <div className="mt-4 inline-flex items-center gap-3 px-5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE]">
              <span className="text-xs text-[#737873]">کد پیگیری مشاوره:</span>
              <span
                data-testid="consultation-tracking-code"
                className="font-mono-code text-lg font-bold text-[#456256] tracking-wider"
              >
                {createdRecord.trackingCode}
              </span>
              <button
                type="button"
                onClick={() => handleCopyCode(createdRecord.trackingCode)}
                className="text-xs font-semibold text-[#557568] hover:underline inline-flex items-center gap-1 no-print cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedCode ? 'کپی شد' : 'کپی'}
              </button>
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">متقاضی</dt>
              <dd className="font-semibold text-[#292D2B]">{createdRecord.patientName}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">موضوع مشاوره</dt>
              <dd className="font-semibold text-[#292D2B]">{createdRecord.topic}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">وضعیت فعلی</dt>
              <dd className="font-semibold text-[#456256]">ثبت‌شده — در صف بررسی پزشک</dd>
            </div>
            <div>
              <dt className="text-xs text-[#737873] mb-0.5">تعداد مدارک پیوست</dt>
              <dd className="font-semibold text-[#292D2B] tabular-nums">
                {toPersianDigits(createdRecord.attachments.length)} فایل
              </dd>
            </div>
          </dl>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2 no-print">
            <button
              type="button"
              onClick={() => {
                setActiveConsultation(createdRecord);
                setMode('track');
              }}
              className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold cursor-pointer"
            >
              مشاهده پرونده و پیگیری پاسخ
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl border border-[#E8E4DE] bg-white hover:bg-[#FAF7F2] text-[#292D2B] text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              چاپ رسید
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatedRecord(null);
                setDescription('');
                setAttachments([]);
              }}
              className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl text-[#535955] hover:text-[#292D2B] text-sm font-medium cursor-pointer"
            >
              ثبت مشاوره جدید
            </button>
          </div>
        </div>
      )}

      {/* TRACK & CONVERSATION MODE */}
      {mode === 'track' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleLookup(trackCode, trackMobile);
            }}
            className="bg-white border border-[#E8E4DE] rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-5">
                <label htmlFor="track-cs-code" className="block text-xs font-bold text-[#292D2B] mb-1.5">
                  کد پیگیری مشاوره
                </label>
                <input
                  id="track-cs-code"
                  type="text"
                  dir="ltr"
                  value={trackCode}
                  onChange={(e) => setTrackCode(e.target.value)}
                  placeholder="CS-1405-2001"
                  className="w-full min-h-[46px] px-4 rounded-xl border border-[#D8D3CB] text-left text-sm font-mono-code text-[#292D2B]"
                />
              </div>
              <div className="sm:col-span-4">
                <label htmlFor="track-cs-mobile" className="block text-xs font-bold text-[#292D2B] mb-1.5">
                  شماره موبایل ثبت‌شده
                </label>
                <input
                  id="track-cs-mobile"
                  type="tel"
                  dir="ltr"
                  value={trackMobile}
                  onChange={(e) => setTrackMobile(e.target.value)}
                  placeholder="09120000101"
                  className="w-full min-h-[46px] px-4 rounded-xl border border-[#D8D3CB] text-left text-sm tabular-nums text-[#292D2B]"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={trackLoading}
                  className="w-full min-h-[46px] px-5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                  {trackLoading ? 'جست‌وجو...' : 'مشاهده وضعیت'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-[#737873]">
              <span>نمونه برای مشاهده فوری پاسخ پزشک:</span>
              <button
                type="button"
                onClick={() => {
                  setTrackCode('CS-1405-2001');
                  setTrackMobile('09120000101');
                  handleLookup('CS-1405-2001', '09120000101');
                }}
                className="font-mono-code text-[#456256] hover:underline cursor-pointer"
              >
                CS-1405-2001 (پاسخ داده‌شده)
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  setTrackCode('CS-1405-2002');
                  setTrackMobile('09120000102');
                  handleLookup('CS-1405-2002', '09120000102');
                }}
                className="font-mono-code text-[#456256] hover:underline cursor-pointer"
              >
                CS-1405-2002 (در حال بررسی)
              </button>
            </div>
          </form>

          {trackError && (
            <div className="p-4 rounded-xl bg-[#FDF2F2] border border-[#EBCACA] text-sm text-[#B85252]">
              {trackError}
            </div>
          )}

          {followUpMsg && (
            <div className="p-4 rounded-xl bg-[#EEF7F3] border border-[#BFE0D1] text-sm text-[#2F6B52] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{followUpMsg}</span>
            </div>
          )}

          {activeConsultation && (
            <div className="bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E8E4DE]">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5 text-xs mb-1.5">
                    <span
                      className={`px-2.5 py-1 rounded-lg border font-bold ${CONSULTATION_STATUS_META[activeConsultation.status].bg} ${CONSULTATION_STATUS_META[activeConsultation.status].text} ${CONSULTATION_STATUS_META[activeConsultation.status].border}`}
                    >
                      {CONSULTATION_STATUS_META[activeConsultation.status].label}
                    </span>
                    <span className="font-mono-code font-bold text-[#292D2B]">
                      {activeConsultation.trackingCode}
                    </span>
                    <span className="text-[#737873]">· {activeConsultation.patientName}</span>
                  </div>
                  <h2 className="text-lg font-bold text-[#292D2B]">{activeConsultation.topic}</h2>
                </div>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[40px] px-4 rounded-xl border border-[#E8E4DE] hover:bg-[#FAF7F2] text-xs font-semibold text-[#292D2B] inline-flex items-center gap-1.5 self-start sm:self-auto no-print cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  چاپ خلاصه مشاوره
                </button>
              </div>

              {/* Conversation Thread */}
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-[#292D2B]">گفت‌وگو و پاسخ پزشک</h3>
                <div className="space-y-3">
                  {activeConsultation.messages.map((msg) => {
                    const isClinic = msg.senderRole !== 'patient';
                    return (
                      <div
                        key={msg.id}
                        className={`p-4 rounded-2xl border ${
                          isClinic
                            ? 'bg-[#F1F5F3] border-[#D4E0DA]'
                            : 'bg-[#FAF7F2] border-[#E8E4DE]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs mb-2">
                          <span className="font-bold text-[#292D2B]">
                            {msg.senderName}{' '}
                            <span className="font-normal text-[#737873]">
                              (
                              {msg.senderRole === 'doctor'
                                ? 'پزشک'
                                : msg.senderRole === 'secretary'
                                  ? 'منشی مطب'
                                  : 'مراجعه‌کننده'}
                              )
                            </span>
                          </span>
                          <span className="text-[#737873] font-mono-code text-[11px]">
                            {msg.createdAt.slice(0, 16)}
                          </span>
                        </div>
                        <p className="text-sm text-[#292D2B] leading-7 whitespace-pre-line">
                          {msg.body}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Attachments List */}
              {activeConsultation.attachments.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-[#E8E4DE]">
                  <h3 className="text-sm font-bold text-[#292D2B]">مدارک ارسال‌شده</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeConsultation.attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-[#557568] shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#292D2B] truncate">
                              {att.originalName}
                            </p>
                            <p className="text-[11px] text-[#737873] tabular-nums">
                              {formatFileSize(att.sizeBytes)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadAttachment(
                              activeConsultation.trackingCode,
                              att.id,
                              att.originalName,
                              activeConsultation.patientMobile
                            )
                          }
                          className="min-h-[36px] px-3 rounded-lg bg-white border border-[#D4E0DA] text-[#456256] hover:bg-[#F1F5F3] text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          دریافت
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Patient Follow-up Message Form */}
              {activeConsultation.status !== 'closed' && (
                <form
                  onSubmit={handleSendFollowUp}
                  className="pt-5 border-t border-[#E8E4DE] space-y-3 no-print"
                >
                  <label htmlFor="followup-text" className="block text-sm font-bold text-[#292D2B]">
                    ارسال پیام یا مدرک تکمیلی
                  </label>
                  <textarea
                    id="followup-text"
                    rows={2}
                    value={followUpText}
                    onChange={(e) => setFollowUpText(e.target.value)}
                    placeholder="اگر توضیح تکمیلی یا پرسش پیرو پاسخ پزشک دارید اینجا بنویسید..."
                    className="w-full px-4 py-3 rounded-xl border border-[#D8D3CB] bg-white text-sm text-[#292D2B]"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="min-h-[40px] px-4 py-2 rounded-xl border border-[#D4E0DA] bg-[#F1F5F3] text-[#456256] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                      <FileUp className="w-3.5 h-3.5" />
                      <span>
                        پیوست مدرک جدید ({toPersianDigits(followUpFiles.length)})
                      </span>
                      <input
                        type="file"
                        multiple
                        accept=".jpg,.jpeg,.png,.webp,.pdf"
                        onChange={(e) => {
                          handleSelectFiles(e.target.files, 'followup');
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={followUpBusy}
                      className="min-h-[42px] px-5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {followUpBusy ? 'در حال ارسال...' : 'ارسال تکمیلی'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
