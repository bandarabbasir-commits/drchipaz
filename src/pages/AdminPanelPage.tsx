import {
  Ban,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  FileText,
  LayoutDashboard,
  Lock,
  LogOut,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  Stethoscope,
  Unlink,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setAdminToken } from '../lib/api';
import {
  addDaysIso,
  formatJalaliFull,
  formatJalaliShort,
  formatToman,
  getTehranNow,
  PERSIAN_WEEKDAYS,
  toPersianDigits,
} from '../shared/jalali';
import type {
  AdminDashboardStats,
  AdminSlot,
  AdminUserSummary,
  AppointmentRecord,
  AuditLogItem,
  BaleMessageItem,
  ConsultationRecord,
  ConsultationStatus,
  DoctorProfile,
  PatientDirectoryItem,
  ScheduleException,
  WorkingHourRule,
} from '../shared/types';

type AdminTab =
  | 'dashboard'
  | 'schedules'
  | 'appointments'
  | 'consultations'
  | 'patients'
  | 'bale'
  | 'settings';

interface AdminPanelPageProps {
  doctor: DoctorProfile;
  onClinicUpdated: () => Promise<void>;
}

const ROLE_LABELS: Record<AdminUserSummary['role'], string> = {
  super_admin: 'مدیر اصلی سامانه',
  doctor: 'پزشک مطب',
  secretary: 'منشی مطب',
};

const CONSULTATION_STATUS_META: Record<
  ConsultationStatus,
  { label: string; colorClass: string }
> = {
  submitted: { label: 'ثبت‌شده (منتظر بررسی)', colorClass: 'text-[#B57F2D]' },
  under_review: { label: 'در حال بررسی', colorClass: 'text-[#557568]' },
  needs_info: { label: 'نیاز به اطلاعات تکمیلی', colorClass: 'text-[#8C4E5B]' },
  answered: { label: 'پاسخ داده شده', colorClass: 'text-[#43866B]' },
  closed: { label: 'بسته‌شده', colorClass: 'text-[#737873]' },
};

export function AdminPanelPage({ doctor, onClinicUpdated }: AdminPanelPageProps) {
  const [authStatus, setAuthStatus] = useState<{
    needsSetup: boolean;
    envConfigured: boolean;
  } | null>(null);
  const [user, setUser] = useState<AdminUserSummary | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // First-run setup form
  const [setupAdminPass, setSetupAdminPass] = useState('');
  const [setupDoctorPass, setSetupDoctorPass] = useState('');
  const [setupSecretaryPass, setSetupSecretaryPass] = useState('');

  // Login form
  const [loginUsername, setLoginUsername] = useState<'admin' | 'doctor' | 'secretary'>('admin');
  const [loginPassword, setLoginPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Workspace states
  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [workingHours, setWorkingHours] = useState<WorkingHourRule[]>([]);
  const [exceptions, setExceptions] = useState<ScheduleException[]>([]);
  const [slots, setSlots] = useState<AdminSlot[]>([]);
  const [appointments, setAppointments] = useState<AppointmentRecord[]>([]);
  const [consultations, setConsultations] = useState<ConsultationRecord[]>([]);
  const [patients, setPatients] = useState<PatientDirectoryItem[]>([]);
  const [baleSummary, setBaleSummary] = useState<{
    botMode: 'live' | 'sandbox';
    botUsername: string;
    webhookSecretConfigured: boolean;
    connectedPatients: number;
    unconnectedPatients: number;
    sentMessages: number;
    queuedMessages: number;
    failedMessages: number;
    webhookEventsProcessed: number;
  } | null>(null);
  const [baleMessages, setBaleMessages] = useState<BaleMessageItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  // Schedule controls
  const todayIso = useMemo(() => getTehranNow().isoDate, []);
  const [scheduleView, setScheduleView] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [genFrom, setGenFrom] = useState(addDaysIso(todayIso, 11));
  const [genTo, setGenTo] = useState(addDaysIso(todayIso, 18));
  const [selectedSlotIds, setSelectedSlotIds] = useState<number[]>([]);
  const [blockReason, setBlockReason] = useState('');
  const [blockingSlotId, setBlockingSlotId] = useState<number | null>(null);
  const [editingSlot, setEditingSlot] = useState<{
    id: number;
    startTime: string;
    endTime: string;
    reason: string;
  } | null>(null);
  const [holidayDate, setHolidayDate] = useState(addDaysIso(todayIso, 5));
  const [holidayReason, setHolidayReason] = useState('مرخصی پزشک');

  // Search & filters
  const [apptFilter, setApptFilter] = useState('all');
  const [apptSearch, setApptSearch] = useState('');
  const [patientSearch, setPatientSearch] = useState('');
  const [consultFilter, setConsultFilter] = useState('all');
  const [consultSearch, setConsultSearch] = useState('');
  const [selectedConsultCode, setSelectedConsultCode] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyTargetStatus, setReplyTargetStatus] = useState<ConsultationStatus>('answered');
  const [downloadingAttId, setDownloadingAttId] = useState<number | null>(null);

  // Settings form
  const [settingsForm, setSettingsForm] = useState({
    fullName: doctor.fullName,
    specialty: doctor.specialty,
    medicalCouncilCode: doctor.medicalCouncilCode,
    isSampleProfile: doctor.isSampleProfile,
    bio: doctor.bio,
    clinicName: doctor.clinicName,
    clinicAddress: doctor.clinicAddress,
    clinicPhone: doctor.clinicPhone,
    visitInstructions: doctor.visitInstructions,
    cancellationHoursLimit: doctor.cancellationHoursLimit,
    onlinePaymentEnabled: doctor.onlinePaymentEnabled,
    inPersonPaymentEnabled: doctor.inPersonPaymentEnabled,
  });

  const [notice, setNotice] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .getAdminAuthStatus()
      .then((s) => setAuthStatus(s))
      .catch(() => setAuthError('خطا در بررسی وضعیت احراز هویت مدیریت.'))
      .finally(() => setAuthLoading(false));
  }, []);

  const can = (perm: string) => Boolean(user?.permissions.includes(perm));

  const loadWorkspaceData = useCallback(async () => {
    if (!user) return;
    setPanelError(null);
    try {
      const [dash, sched, appts, pats, baleDash, baleMsgs] = await Promise.all([
        api.getAdminDashboard(),
        api.getAdminSchedules(todayIso, addDaysIso(todayIso, 30)),
        api.getAdminAppointments({ status: apptFilter, q: apptSearch }),
        api.getAdminPatients(patientSearch),
        api.getAdminBaleDashboard(),
        api.getAdminBaleMessages(),
      ]);
      setStats(dash);
      setWorkingHours(sched.workingHours);
      setExceptions(sched.exceptions);
      setSlots(sched.slots);
      setAppointments(appts.appointments);
      setPatients(pats.patients);
      setBaleSummary(baleDash);
      setBaleMessages(baleMsgs.messages);

      if (user.permissions.includes('consultations:read')) {
        const consultRes = await api.getAdminConsultations({
          status: consultFilter,
          q: consultSearch,
        });
        setConsultations(consultRes.consultations);
      }

      if (user.permissions.includes('audit:read')) {
        const logs = await api.getAdminAuditLogs();
        setAuditLogs(logs.logs);
      }
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در بارگذاری داده‌های پنل.');
    }
  }, [user, todayIso, apptFilter, apptSearch, patientSearch, consultFilter, consultSearch]);

  useEffect(() => {
    if (user) {
      loadWorkspaceData();
    }
  }, [user, loadWorkspaceData]);

  const activeConsultation = useMemo(
    () =>
      consultations.find((c) => c.trackingCode === selectedConsultCode) ||
      consultations[0] ||
      null,
    [consultations, selectedConsultCode]
  );

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (setupAdminPass.length < 8) {
      setAuthError('رمز عبور مدیر اصلی باید حداقل ۸ کاراکتر باشد.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const res = await api.bootstrapAdmin({
        adminPassword: setupAdminPass,
        doctorPassword: setupDoctorPass || undefined,
        secretaryPassword: setupSecretaryPass || undefined,
      });
      setAdminToken(res.token);
      setUser(res.user);
      setAuthStatus({ needsSetup: false, envConfigured: false });
      setNotice('رمز عبور نقش‌های مدیریتی با الگوریتم scrypt در سرور ذخیره شد.');
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'خطا در تنظیم اولیه رمز عبور.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const res = await api.loginAdmin({ username: loginUsername, password: loginPassword });
      setAdminToken(res.token);
      setUser(res.user);
      setLoginPassword('');
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'نام کاربری یا رمز عبور نادرست است.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await api.logoutAdmin().catch(() => {});
    setAdminToken(null);
    setUser(null);
  };

  // Schedule Actions
  const handleSaveWorkingHours = async () => {
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      await api.saveAdminSchedules({ workingHours });
      setNotice('برنامه کاری هفتگی ذخیره شد.');
      await loadWorkspaceData();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در ذخیره برنامه کاری.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddHoliday = async () => {
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      await api.saveAdminSchedules({
        exception: {
          exceptionDate: holidayDate,
          isClosed: true,
          reason: holidayReason || 'تعطیلی مطب',
        },
      });
      setNotice('تاریخ تعطیلی/مرخصی ثبت شد و ظرفیت‌های آزاد آن روز مسدود گردیدند.');
      await loadWorkspaceData();
      await onClinicUpdated();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در ثبت تعطیلی.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateSlots = async () => {
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      const res = await api.generateAdminSlots({ fromDate: genFrom, toDate: genTo });
      setNotice(`${toPersianDigits(res.createdCount)} ظرفیت جدید در وضعیت «در انتظار تأیید» تولید شد.`);
      await loadWorkspaceData();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در تولید خودکار ظرفیت‌ها.');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveSelected = async (ids: number[]) => {
    if (!ids.length) return;
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      const res = await api.approveAdminSlots(ids);
      setNotice(`${toPersianDigits(res.approvedCount)} ظرفیت تأیید شد. اکنون آماده انتشار عمومی است.`);
      setSelectedSlotIds([]);
      await loadWorkspaceData();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در تأیید ظرفیت‌ها.');
    } finally {
      setBusy(false);
    }
  };

  const handlePublishSelected = async (ids: number[]) => {
    if (!ids.length) return;
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      const res = await api.publishAdminSlots(ids, 'انتشار از پنل مدیریت');
      setNotice(`${toPersianDigits(res.publishedCount)} ظرفیت تأییدشده با موفقیت منتشر عمومی شد.`);
      setSelectedSlotIds([]);
      await loadWorkspaceData();
      await onClinicUpdated();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در انتشار ظرفیت‌ها.');
    } finally {
      setBusy(false);
    }
  };

  const handleBlockSlot = async (slotId: number, unblock = false) => {
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      await api.blockAdminSlot(slotId, unblock ? 'رفع مسدودیت' : blockReason, unblock);
      setBlockingSlotId(null);
      setBlockReason('');
      setNotice(unblock ? 'مسدودیت ساعت برداشته شد.' : 'ساعت انتخاب‌شده مسدود و دلیل آن ثبت شد.');
      await loadWorkspaceData();
      await onClinicUpdated();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در تغییر وضعیت ساعت.');
    } finally {
      setBusy(false);
    }
  };

  const handleEditSlotSave = async () => {
    if (!editingSlot) return;
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      await api.editAdminSlot(editingSlot.id, {
        startTime: editingSlot.startTime,
        endTime: editingSlot.endTime,
        reason: editingSlot.reason || 'ویرایش ساعت توسط پنل مدیریت',
      });
      setEditingSlot(null);
      setNotice('ساعت ظرفیت با موفقیت ویرایش و دلیل تغییر ثبت شد.');
      await loadWorkspaceData();
      await onClinicUpdated();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در ویرایش ساعت ظرفیت.');
    } finally {
      setBusy(false);
    }
  };

  const handleAppointmentStatus = async (code: string, status: string) => {
    setBusy(true);
    try {
      await api.updateAdminAppointmentStatus(code, status);
      setNotice(`وضعیت نوبت ${code} به‌روزرسانی شد.`);
      await loadWorkspaceData();
      await onClinicUpdated();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در تغییر وضعیت نوبت.');
    } finally {
      setBusy(false);
    }
  };

  const handleConsultationReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConsultation) return;
    if (replyText.trim().length < 4) {
      setPanelError('لطفاً متن پاسخ پزشک یا راهنمایی را به‌صورت کامل وارد کنید.');
      return;
    }
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      const updated = await api.replyAdminConsultation(activeConsultation.trackingCode, {
        replyText: replyText.trim(),
        status: replyTargetStatus,
      });
      setReplyText('');
      setSelectedConsultCode(updated.trackingCode);
      setNotice(`پاسخ مشاوره ${updated.trackingCode} ثبت شد و در سامانه پیگیری قابل مشاهده است.`);
      await loadWorkspaceData();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در ثبت پاسخ مشاوره.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdminDownloadAttachment = async (
    code: string,
    attachmentId: number,
    originalFilename: string
  ) => {
    setDownloadingAttId(attachmentId);
    setPanelError(null);
    try {
      const blob = await api.downloadConsultationAttachment(code, attachmentId, {
        asAdmin: true,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = originalFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'امکان دریافت مدرک پزشکی وجود ندارد.');
    } finally {
      setDownloadingAttId(null);
    }
  };

  const handleRetryMessage = async (id: number) => {
    setBusy(true);
    try {
      await api.retryAdminBaleMessage(id);
      setNotice('تلاش مجدد ارسال پیام در صف انجام شد.');
      await loadWorkspaceData();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'خطا در ارسال مجدد.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setPanelError(null);
    try {
      await api.updateAdminSettings(settingsForm);
      setNotice('تنظیمات مطب و مشخصات پزشک با موفقیت ذخیره شد.');
      await onClinicUpdated();
      await loadWorkspaceData();
    } catch (err) {
      setPanelError(err instanceof ApiError ? err.message : 'شما مجوز ویرایش تنظیمات را ندارید.');
    } finally {
      setBusy(false);
    }
  };

  // Filtered slots for Daily/Weekly/Monthly view
  const visibleSlots = useMemo(() => {
    const horizon =
      scheduleView === 'daily'
        ? todayIso
        : scheduleView === 'weekly'
          ? addDaysIso(todayIso, 7)
          : addDaysIso(todayIso, 30);
    return slots.filter((s) => s.slotDate <= horizon);
  }, [slots, scheduleView, todayIso]);

  const pendingSlots = useMemo(
    () => slots.filter((s) => s.approvalStatus === 'pending_approval'),
    [slots]
  );
  const approvedUnpublishedSlots = useMemo(
    () =>
      slots.filter(
        (s) =>
          s.approvalStatus === 'approved' &&
          s.publishStatus === 'unpublished' &&
          s.bookingStatus !== 'blocked'
      ),
    [slots]
  );

  // =========================================================================
  // AUTH GATE (FIRST-RUN BOOTSTRAP OR ROLE LOGIN)
  // =========================================================================
  if (authLoading) {
    return (
      <div className="max-w-md mx-auto my-16 px-4 text-center text-sm text-[#737873]">
        در حال بررسی وضعیت امنیتی پنل مدیریت...
      </div>
    );
  }

  if (!user) {
    return (
      <section className="max-w-md mx-auto my-12 px-4 pb-20">
        <div className="bg-white border border-[#E8E4DE] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F1F5F3] text-[#557568] flex items-center justify-center mb-4">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[#292D2B]">
              {authStatus?.needsSetup ? 'راه‌اندازی اولیه رمز پنل مدیریت' : 'ورود به پنل مدیریت مطب'}
            </h1>
            <p className="text-xs text-[#737873] mt-1.5 leading-6">
              {authStatus?.needsSetup
                ? 'برای حفاظت از پنل پزشک و منشی، لطفاً رمز عبور اولیه مدیر اصلی را تعیین کنید (ذخیره‌سازی امن با الگوریتم scrypt).'
                : 'احراز هویت نقش‌محور (مدیر اصلی، پزشک، منشی) با نشست امن سرور'}
            </p>
          </div>

          {authError && (
            <div className="p-3 rounded-xl bg-[#FDF2F2] border border-[#F3D1D1] text-xs text-[#B85252]">
              {authError}
            </div>
          )}

          {authStatus?.needsSetup ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div>
                <label htmlFor="setup-admin" className="block text-xs font-semibold text-[#292D2B] mb-1.5">
                  رمز عبور مدیر اصلی (admin) *
                </label>
                <input
                  id="setup-admin"
                  type="password"
                  value={setupAdminPass}
                  onChange={(e) => setSetupAdminPass(e.target.value)}
                  placeholder="حداقل ۸ کاراکتر"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm"
                />
              </div>
              <div>
                <label htmlFor="setup-doctor" className="block text-xs font-semibold text-[#292D2B] mb-1.5">
                  رمز عبور پزشک (اختیاری — پیش‌فرض برابر رمز مدیر)
                </label>
                <input
                  id="setup-doctor"
                  type="password"
                  value={setupDoctorPass}
                  onChange={(e) => setSetupDoctorPass(e.target.value)}
                  placeholder="حداقل ۸ کاراکتر"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm"
                />
              </div>
              <div>
                <label htmlFor="setup-sec" className="block text-xs font-semibold text-[#292D2B] mb-1.5">
                  رمز عبور منشی (اختیاری — دسترسی محدود)
                </label>
                <input
                  id="setup-sec"
                  type="password"
                  value={setupSecretaryPass}
                  onChange={(e) => setSetupSecretaryPass(e.target.value)}
                  placeholder="حداقل ۸ کاراکتر"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full min-h-[46px] rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {authSubmitting ? 'در حال ثبت امن...' : 'ثبت رمز عبور و ورود به پنل'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="login-role" className="block text-xs font-semibold text-[#292D2B] mb-1.5">
                  انتخاب نقش کاربری
                </label>
                <select
                  id="login-role"
                  value={loginUsername}
                  onChange={(e) => setLoginUsername(e.target.value as 'admin' | 'doctor' | 'secretary')}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm bg-white"
                >
                  <option value="admin">مدیر اصلی (admin)</option>
                  <option value="doctor">پزشک مطب (doctor)</option>
                  <option value="secretary">منشی مطب (secretary)</option>
                </select>
              </div>
              <div>
                <label htmlFor="login-pass" className="block text-xs font-semibold text-[#292D2B] mb-1.5">
                  رمز عبور
                </label>
                <input
                  id="login-pass"
                  type="password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="رمز عبور نقش انتخابی"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D8D3CB] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full min-h-[46px] rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {authSubmitting ? 'در حال بررسی...' : 'ورود امن به پنل'}
              </button>
            </form>
          )}
        </div>
      </section>
    );
  }

  // =========================================================================
  // AUTHENTICATED ADMIN WORKSPACE (SIDEBAR + MAIN VIEWPORT)
  // =========================================================================
  const navItems: Array<{
    id: AdminTab;
    label: string;
    icon: typeof LayoutDashboard;
    badgeCount?: number;
  }> = [
    { id: 'dashboard', label: 'داشبورد عملکرد', icon: LayoutDashboard },
    { id: 'schedules', label: 'تقویم و ظرفیت‌ها', icon: Calendar },
    { id: 'appointments', label: 'مدیریت نوبت‌ها', icon: ClipboardList },
    {
      id: 'consultations',
      label: 'مشاوره آنلاین',
      icon: Stethoscope,
      badgeCount: stats?.pendingConsultations || 0,
    },
    { id: 'patients', label: 'پرونده بیماران', icon: Users },
    { id: 'bale', label: 'مدیریت پیام‌رسان بله', icon: MessageSquare },
    { id: 'settings', label: 'تنظیمات و امنیت', icon: Settings },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 pb-24">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sidebar Navigation */}
        <aside className="lg:col-span-3 bg-white border border-[#E8E4DE] rounded-2xl p-4 space-y-5">
          <div className="pb-4 border-b border-[#E8E4DE]">
            <p className="text-xs text-[#737873]">نشست فعال مدیریتی</p>
            <p className="text-sm font-bold text-[#292D2B] mt-1">{user.fullName}</p>
            <p className="text-xs text-[#557568] mt-0.5">{ROLE_LABELS[user.role]}</p>
          </div>

          <nav aria-label="بخش‌های پنل مدیریت" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    setPanelError(null);
                    setTab(item.id);
                  }}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center justify-between gap-2 text-sm transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#557568] text-white font-semibold'
                      : 'text-[#3F4541] hover:bg-[#FAF7F2]'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badgeCount ? (
                    <span
                      className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded-md ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-[#FCF4F6] text-[#8C4E5B]'
                      }`}
                    >
                      {toPersianDigits(item.badgeCount)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="pt-4 border-t border-[#E8E4DE]">
            <button
              type="button"
              onClick={handleLogout}
              className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#E8E4DE] hover:bg-[#FDF2F2] hover:text-[#B85252] hover:border-[#F3D1D1] text-xs font-medium text-[#535955] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              خروج امن از پنل
            </button>
          </div>
        </aside>

        {/* Main Workspace Content */}
        <div className="lg:col-span-9 space-y-6">
          {/* Context Top Bar */}
          <div className="bg-white border border-[#E8E4DE] rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs text-[#737873]">
                پنل مدیریت مطب / {navItems.find((n) => n.id === tab)?.label}
              </p>
              <h1 className="text-lg font-bold text-[#292D2B] mt-0.5">
                {navItems.find((n) => n.id === tab)?.label}
              </h1>
            </div>
            <button
              type="button"
              onClick={() => loadWorkspaceData()}
              className="min-h-[40px] px-4 rounded-xl border border-[#E8E4DE] hover:bg-[#FAF7F2] text-xs font-medium text-[#292D2B] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              به‌روزرسانی داده‌ها
            </button>
          </div>

          {notice && (
            <div className="p-4 rounded-xl bg-[#EEF7F3] border border-[#C8E3D8] text-sm text-[#43866B] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {panelError && (
            <div className="p-4 rounded-xl bg-[#FDF2F2] border border-[#F3D1D1] text-sm text-[#B85252]">
              {panelError}
            </div>
          )}

          {/* TAB 1: DASHBOARD */}
          {tab === 'dashboard' && stats && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[
                  { label: 'نوبت‌های امروز', val: stats.todayAppointments, tone: 'text-[#292D2B]' },
                  { label: 'نوبت‌های آینده', val: stats.upcomingAppointments, tone: 'text-[#557568]' },
                  { label: 'مشاوره‌های منتظر پاسخ', val: stats.pendingConsultations, tone: 'text-[#8C4E5B]' },
                  { label: 'ظرفیت آزاد منتشرشده', val: stats.freePublishedSlots, tone: 'text-[#43866B]' },
                  { label: 'ظرفیت منتظر تأیید', val: stats.pendingApprovalSlots, tone: 'text-[#B57F2D]' },
                  { label: 'نوبت‌های لغوشده', val: stats.cancelledAppointments, tone: 'text-[#B85252]' },
                  { label: 'پیام‌های بله در صف', val: stats.baleQueuedMessages, tone: 'text-[#292D2B]' },
                  { label: 'حساب‌های متصل بله', val: stats.baleConnectedPatients, tone: 'text-[#557568]' },
                ].map((kpi) => (
                  <div key={kpi.label} className="bg-white border border-[#E8E4DE] rounded-2xl p-4 sm:p-5">
                    <p className="text-xs text-[#737873] mb-2">{kpi.label}</p>
                    <p className={`text-2xl font-extrabold tabular-nums ${kpi.tone}`}>
                      {toPersianDigits(kpi.val)}
                    </p>
                  </div>
                ))}
              </div>

              {stats.pendingConsultations > 0 && can('consultations:read') && (
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold text-[#292D2B]">
                      {toPersianDigits(stats.pendingConsultations)} درخواست مشاوره آنلاین در انتظار بررسی و پاسخ پزشک است
                    </p>
                    <p className="text-xs text-[#535955] mt-1">
                      مدارک پزشکی پیوست‌شده را مشاهده کنید و پاسخ راهنما را برای نمایش در پیگیری بیمار ثبت نمایید.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('consultations')}
                    className="min-h-[42px] px-5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    بررسی مشاوره‌های آنلاین
                  </button>
                </div>
              )}

              {stats.pendingApprovalSlots > 0 && can('schedules:approve') && (
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-bold text-[#292D2B]">
                      {toPersianDigits(stats.pendingApprovalSlots)} ساعت کاری در انتظار تأیید و انتشار است
                    </p>
                    <p className="text-xs text-[#535955] mt-1">
                      بیماران تا پیش از تأیید و انتشار عمومی، این ساعت‌ها را در تقویم مشاهده نمی‌کنند.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('schedules')}
                    className="min-h-[42px] px-5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    بررسی و تأیید ظرفیت‌ها
                  </button>
                </div>
              )}

              {/* Recent appointments compact table */}
              <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E8E4DE] flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#292D2B]">آخرین نوبت‌های ثبت‌شده</h2>
                  <button
                    type="button"
                    onClick={() => setTab('appointments')}
                    className="text-xs text-[#557568] font-medium hover:underline cursor-pointer"
                  >
                    مشاهده همه
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-[#FAF7F2] text-[#737873] border-b border-[#E8E4DE]">
                      <tr>
                        <th className="py-3 px-4 font-semibold">کد پیگیری</th>
                        <th className="py-3 px-4 font-semibold">بیمار</th>
                        <th className="py-3 px-4 font-semibold">تاریخ و ساعت</th>
                        <th className="py-3 px-4 font-semibold">پرداخت</th>
                        <th className="py-3 px-4 font-semibold">وضعیت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E4DE]">
                      {appointments.slice(0, 6).map((a) => (
                        <tr key={a.id} className="hover:bg-[#FAF7F2]">
                          <td className="py-3 px-4 font-mono-code font-semibold text-[#557568]">
                            {a.trackingCode}
                          </td>
                          <td className="py-3 px-4 font-medium text-[#292D2B]">{a.patientName}</td>
                          <td className="py-3 px-4 tabular-nums text-[#535955]">
                            {formatJalaliShort(a.slotDate)} · {toPersianDigits(a.startTime)}
                          </td>
                          <td className="py-3 px-4 text-[#535955]">
                            {a.paymentStatus === 'paid' ? 'پرداخت‌شده' : 'حضوری'}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#292D2B]">
                            {a.status === 'confirmed'
                              ? 'قطعی'
                              : a.status === 'cancelled'
                                ? 'لغو'
                                : a.status === 'completed'
                                  ? 'انجام‌شده'
                                  : a.status}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: SCHEDULE & CAPACITY WORKFLOW */}
          {tab === 'schedules' && (
            <div className="space-y-6">
              {/* Step-by-Step Workflow Banner */}
              <div className="bg-white border border-[#E8E4DE] rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-[#292D2B]">
                      تولید، تأیید و انتشار ظرفیت‌های کاری
                    </h2>
                    <p className="text-xs text-[#737873] mt-0.5">
                      گردش کار ۳ مرحله‌ای مستقل: ۱) تولید خودکار ← ۲) تأیید پزشک/مدیر ← ۳) انتشار عمومی
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-[#F4EFE7] rounded-xl self-start">
                    {[
                      { id: 'daily', label: 'روزانه' },
                      { id: 'weekly', label: 'هفتگی' },
                      { id: 'monthly', label: 'ماهانه' },
                    ].map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setScheduleView(v.id as 'daily' | 'weekly' | 'monthly')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                          scheduleView === v.id ? 'bg-white text-[#292D2B] shadow-sm' : 'text-[#737873]'
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Auto Generate Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-[#E8E4DE] items-end">
                  <div>
                    <label htmlFor="gen-from" className="block text-xs font-medium text-[#535955] mb-1">
                      از تاریخ ({formatJalaliShort(genFrom)})
                    </label>
                    <input
                      id="gen-from"
                      type="date"
                      value={genFrom}
                      onChange={(e) => setGenFrom(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB] text-xs font-mono-code"
                    />
                  </div>
                  <div>
                    <label htmlFor="gen-to" className="block text-xs font-medium text-[#535955] mb-1">
                      تا تاریخ ({formatJalaliShort(genTo)})
                    </label>
                    <input
                      id="gen-to"
                      type="date"
                      value={genTo}
                      onChange={(e) => setGenTo(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB] text-xs font-mono-code"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleGenerateSlots}
                    className="min-h-[42px] px-4 rounded-xl bg-[#292D2B] hover:bg-[#3F4541] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    تولید خودکار ظرفیت‌ها
                  </button>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy || !can('schedules:approve') || pendingSlots.length === 0}
                      onClick={() =>
                        handleApproveSelected(
                          selectedSlotIds.length ? selectedSlotIds : pendingSlots.map((s) => s.id)
                        )
                      }
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#B57F2D] disabled:bg-[#D8D3CB] text-white text-xs font-semibold cursor-pointer"
                    >
                      تأیید ({toPersianDigits(pendingSlots.length)})
                    </button>
                    <button
                      type="button"
                      disabled={busy || !can('schedules:publish') || approvedUnpublishedSlots.length === 0}
                      onClick={() =>
                        handlePublishSelected(
                          selectedSlotIds.length
                            ? selectedSlotIds
                            : approvedUnpublishedSlots.map((s) => s.id)
                        )
                      }
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#557568] disabled:bg-[#D8D3CB] text-white text-xs font-semibold cursor-pointer"
                    >
                      انتشار ({toPersianDigits(approvedUnpublishedSlots.length)})
                    </button>
                  </div>
                </div>
              </div>

              {/* Slots Management Table */}
              <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E8E4DE] flex items-center justify-between text-xs text-[#535955]">
                  <span>
                    تعداد ظرفیت‌ها در نمای انتخابی: <strong>{toPersianDigits(visibleSlots.length)}</strong>
                  </span>
                  {selectedSlotIds.length > 0 && (
                    <span>{toPersianDigits(selectedSlotIds.length)} مورد انتخاب‌شده</span>
                  )}
                </div>
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-[#FAF7F2] text-[#737873] border-b border-[#E8E4DE] sticky top-0">
                      <tr>
                        <th className="py-3 px-3">انتخاب</th>
                        <th className="py-3 px-3">تاریخ شمسی</th>
                        <th className="py-3 px-3">ساعت</th>
                        <th className="py-3 px-3">وضعیت تأیید</th>
                        <th className="py-3 px-3">انتشار</th>
                        <th className="py-3 px-3">رزرو</th>
                        <th className="py-3 px-3">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E4DE]">
                      {visibleSlots.map((s) => (
                        <tr key={s.id} className="hover:bg-[#FAF7F2]">
                          <td className="py-2.5 px-3">
                            <input
                              type="checkbox"
                              checked={selectedSlotIds.includes(s.id)}
                              onChange={(e) => {
                                setSelectedSlotIds((prev) =>
                                  e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)
                                );
                              }}
                              className="accent-[#557568]"
                            />
                          </td>
                          <td className="py-2.5 px-3 font-medium text-[#292D2B]">
                            {formatJalaliFull(s.slotDate)}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-semibold">
                            {toPersianDigits(s.startTime)} - {toPersianDigits(s.endTime)}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={
                                s.approvalStatus === 'approved'
                                  ? 'text-[#43866B] font-semibold'
                                  : 'text-[#B57F2D] font-semibold'
                              }
                            >
                              {s.approvalStatus === 'approved' ? 'تأییدشده' : 'در انتظار تأیید'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={
                                s.publishStatus === 'published'
                                  ? 'text-[#557568] font-semibold'
                                  : 'text-[#737873]'
                              }
                            >
                              {s.publishStatus === 'published' ? 'منتشرشده' : 'منتشرنشده'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            {s.bookingStatus === 'booked'
                              ? `رزروشده (${s.patientName || s.appointmentCode})`
                              : s.bookingStatus === 'blocked'
                                ? `مسدود (${s.blockReason || '—'})`
                                : s.bookingStatus === 'held'
                                  ? 'رزرو موقت'
                                  : 'آزاد'}
                          </td>
                          <td className="py-2.5 px-3 space-x-2 space-x-reverse whitespace-nowrap">
                            {s.bookingStatus === 'available' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBlockingSlotId(null);
                                    setEditingSlot({
                                      id: s.id,
                                      startTime: s.startTime,
                                      endTime: s.endTime,
                                      reason: '',
                                    });
                                  }}
                                  className="text-[#557568] hover:underline font-medium cursor-pointer"
                                >
                                  ویرایش
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSlot(null);
                                    setBlockingSlotId(blockingSlotId === s.id ? null : s.id);
                                  }}
                                  className="text-[#B85252] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  مسدود
                                </button>
                              </>
                            )}
                            {s.bookingStatus === 'blocked' && (
                              <button
                                type="button"
                                onClick={() => handleBlockSlot(s.id, true)}
                                className="text-[#557568] hover:underline cursor-pointer"
                              >
                                رفع مسدودیت
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {editingSlot && (
                  <div className="p-4 bg-[#F1F5F3] border-t border-[#D4E0DA] grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-center">
                    <input
                      type="time"
                      value={editingSlot.startTime}
                      onChange={(e) => setEditingSlot({ ...editingSlot, startTime: e.target.value })}
                      className="min-h-[40px] px-3 rounded-lg border border-[#D8D3CB] bg-white text-xs font-mono-code"
                    />
                    <input
                      type="time"
                      value={editingSlot.endTime}
                      onChange={(e) => setEditingSlot({ ...editingSlot, endTime: e.target.value })}
                      className="min-h-[40px] px-3 rounded-lg border border-[#D8D3CB] bg-white text-xs font-mono-code"
                    />
                    <input
                      type="text"
                      value={editingSlot.reason}
                      onChange={(e) => setEditingSlot({ ...editingSlot, reason: e.target.value })}
                      placeholder="دلیل تغییر ساعت"
                      className="sm:col-span-2 min-h-[40px] px-3 rounded-lg border border-[#D8D3CB] bg-white text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleEditSlotSave}
                        className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#557568] text-white text-xs font-semibold cursor-pointer"
                      >
                        ذخیره
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingSlot(null)}
                        className="min-h-[40px] px-3 rounded-lg bg-white border border-[#E8E4DE] text-xs cursor-pointer"
                      >
                        لغو
                      </button>
                    </div>
                  </div>
                )}

                {blockingSlotId && (
                  <div className="p-4 bg-[#FDF2F2] border-t border-[#F3D1D1] flex flex-col sm:flex-row items-center gap-3">
                    <input
                      type="text"
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                      placeholder="دلیل مسدودسازی ساعت (الزامی برای ثبت در تاریخچه)"
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#F3D1D1] bg-white text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleBlockSlot(blockingSlotId, false)}
                      className="min-h-[40px] px-4 rounded-lg bg-[#B85252] text-white text-xs font-semibold cursor-pointer"
                    >
                      ثبت مسدودسازی
                    </button>
                  </div>
                )}
              </div>

              {/* Weekly Working Hours & Holidays */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-8 bg-white border border-[#E8E4DE] rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#292D2B]">برنامه کاری هفتگی و زمان استراحت</h3>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSaveWorkingHours}
                      className="min-h-[38px] px-4 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold cursor-pointer"
                    >
                      ذخیره برنامه هفتگی
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {workingHours.map((wh, idx) => (
                      <div
                        key={wh.dayOfWeek}
                        className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center p-2.5 rounded-xl bg-[#FAF7F2] text-xs"
                      >
                        <label className="flex items-center gap-2 font-semibold text-[#292D2B]">
                          <input
                            type="checkbox"
                            checked={wh.isActive}
                            onChange={(e) => {
                              const next = [...workingHours];
                              next[idx] = { ...wh, isActive: e.target.checked };
                              setWorkingHours(next);
                            }}
                            className="accent-[#557568]"
                          />
                          {PERSIAN_WEEKDAYS[wh.dayOfWeek]}
                        </label>
                        <input
                          type="time"
                          value={wh.startTime}
                          onChange={(e) => {
                            const next = [...workingHours];
                            next[idx] = { ...wh, startTime: e.target.value };
                            setWorkingHours(next);
                          }}
                          className="px-2 py-1.5 rounded-lg border border-[#E8E4DE] bg-white font-mono-code"
                        />
                        <input
                          type="time"
                          value={wh.endTime}
                          onChange={(e) => {
                            const next = [...workingHours];
                            next[idx] = { ...wh, endTime: e.target.value };
                            setWorkingHours(next);
                          }}
                          className="px-2 py-1.5 rounded-lg border border-[#E8E4DE] bg-white font-mono-code"
                        />
                        <input
                          type="number"
                          min={10}
                          max={90}
                          value={wh.slotDurationMinutes}
                          onChange={(e) => {
                            const next = [...workingHours];
                            next[idx] = { ...wh, slotDurationMinutes: Number(e.target.value) };
                            setWorkingHours(next);
                          }}
                          className="px-2 py-1.5 rounded-lg border border-[#E8E4DE] bg-white tabular-nums"
                          title="مدت هر نوبت (دقیقه)"
                        />
                        <input
                          type="time"
                          value={wh.breakStart || ''}
                          onChange={(e) => {
                            const next = [...workingHours];
                            next[idx] = { ...wh, breakStart: e.target.value || null };
                            setWorkingHours(next);
                          }}
                          className="px-2 py-1.5 rounded-lg border border-[#E8E4DE] bg-white font-mono-code"
                          title="شروع استراحت"
                        />
                        <input
                          type="time"
                          value={wh.breakEnd || ''}
                          onChange={(e) => {
                            const next = [...workingHours];
                            next[idx] = { ...wh, breakEnd: e.target.value || null };
                            setWorkingHours(next);
                          }}
                          className="px-2 py-1.5 rounded-lg border border-[#E8E4DE] bg-white font-mono-code"
                          title="پایان استراحت"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="xl:col-span-4 bg-white border border-[#E8E4DE] rounded-2xl p-5 space-y-4">
                  <h3 className="text-sm font-bold text-[#292D2B]">ثبت تعطیلی و مرخصی</h3>
                  <div className="space-y-3 text-xs">
                    <input
                      type="date"
                      value={holidayDate}
                      onChange={(e) => setHolidayDate(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl border border-[#D8D3CB] font-mono-code"
                    />
                    <input
                      type="text"
                      value={holidayReason}
                      onChange={(e) => setHolidayReason(e.target.value)}
                      placeholder="علت تعطیلی یا مرخصی"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-[#D8D3CB]"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleAddHoliday}
                      className="w-full min-h-[40px] rounded-xl bg-[#292D2B] text-white font-semibold cursor-pointer"
                    >
                      ثبت روز تعطیل
                    </button>
                  </div>
                  {exceptions.length > 0 && (
                    <ul className="pt-3 border-t border-[#E8E4DE] space-y-2 text-xs">
                      {exceptions.map((ex) => (
                        <li key={ex.id} className="flex justify-between text-[#535955]">
                          <span>{formatJalaliShort(ex.exceptionDate)}</span>
                          <span className="text-[#B85252]">{ex.reason}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: APPOINTMENTS */}
          {tab === 'appointments' && (
            <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-[#E8E4DE] flex flex-col sm:flex-row gap-3 justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-[#737873] absolute right-3 top-3" />
                  <input
                    type="text"
                    value={apptSearch}
                    onChange={(e) => setApptSearch(e.target.value)}
                    placeholder="جست‌وجو با کد پیگیری، نام بیمار یا موبایل..."
                    className="w-full min-h-[40px] pr-9 pl-3 rounded-xl border border-[#D8D3CB] text-xs"
                  />
                </div>
                <select
                  value={apptFilter}
                  onChange={(e) => setApptFilter(e.target.value)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#D8D3CB] text-xs bg-white"
                >
                  <option value="all">همه وضعیت‌ها</option>
                  <option value="confirmed">قطعی‌شده</option>
                  <option value="pending_payment">در انتظار پرداخت</option>
                  <option value="completed">انجام‌شده</option>
                  <option value="cancelled">لغوشده</option>
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-[#FAF7F2] text-[#737873] border-b border-[#E8E4DE]">
                    <tr>
                      <th className="py-3 px-4">کد</th>
                      <th className="py-3 px-4">بیمار و تماس</th>
                      <th className="py-3 px-4">تاریخ و ساعت</th>
                      <th className="py-3 px-4">کانال و پرداخت</th>
                      <th className="py-3 px-4">وضعیت</th>
                      <th className="py-3 px-4">تغییر وضعیت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E4DE]">
                    {appointments.map((a) => (
                      <tr key={a.id} className="hover:bg-[#FAF7F2]">
                        <td className="py-3 px-4 font-mono-code font-bold text-[#557568]">
                          {a.trackingCode}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-[#292D2B]">{a.patientName}</p>
                          <p className="text-[#737873] tabular-nums">{toPersianDigits(a.patientMobile)}</p>
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          {formatJalaliShort(a.slotDate)} · {toPersianDigits(a.startTime)}
                        </td>
                        <td className="py-3 px-4 text-[#535955]">
                          {a.channel === 'bale_miniapp' ? 'مینی‌اپ بله' : 'وب‌سایت'} ·{' '}
                          {a.paymentStatus === 'paid' ? 'پرداخت‌شده' : 'حضوری'} (
                          {a.feeToman > 0 ? formatToman(a.feeToman) : 'اعلام توسط مطب'})
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#292D2B]">
                          {a.status === 'confirmed'
                            ? 'قطعی'
                            : a.status === 'cancelled'
                              ? 'لغو'
                              : a.status === 'completed'
                                ? 'ویزیت‌شده'
                                : a.status === 'no_show'
                                  ? 'عدم حضور'
                                  : a.status}
                        </td>
                        <td className="py-3 px-4 space-x-2 space-x-reverse">
                          {a.status === 'confirmed' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleAppointmentStatus(a.trackingCode, 'completed')}
                                className="text-[#43866B] hover:underline font-medium cursor-pointer"
                              >
                                انجام شد
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAppointmentStatus(a.trackingCode, 'cancelled')}
                                className="text-[#B85252] hover:underline font-medium cursor-pointer"
                              >
                                لغو
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: ONLINE CONSULTATIONS & DOCUMENTS */}
          {tab === 'consultations' && (
            <div className="space-y-5">
              {/* Filter Bar */}
              <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4 flex flex-col sm:flex-row gap-3 justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-[#737873] absolute right-3 top-3" />
                  <input
                    type="text"
                    value={consultSearch}
                    onChange={(e) => setConsultSearch(e.target.value)}
                    placeholder="جست‌وجو با کد CS-...، نام بیمار، موبایل یا موضوع..."
                    className="w-full min-h-[40px] pr-9 pl-3 rounded-xl border border-[#D8D3CB] text-xs"
                  />
                </div>
                <select
                  value={consultFilter}
                  onChange={(e) => setConsultFilter(e.target.value)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#D8D3CB] text-xs bg-white"
                >
                  <option value="all">همه وضعیت‌های مشاوره</option>
                  <option value="submitted">ثبت‌شده (جدید)</option>
                  <option value="under_review">در حال بررسی</option>
                  <option value="needs_info">نیاز به اطلاعات تکمیلی</option>
                  <option value="answered">پاسخ داده شده</option>
                  <option value="closed">بسته‌شده</option>
                </select>
              </div>

              {consultations.length === 0 ? (
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-10 text-center text-sm text-[#737873]">
                  درخواست مشاوره‌ای مطابق فیلتر انتخابی یافت نشد.
                </div>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                  {/* Consultation Queue List */}
                  <div className="xl:col-span-5 bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden divide-y divide-[#E8E4DE]">
                    {consultations.map((c) => {
                      const isSelected = activeConsultation?.trackingCode === c.trackingCode;
                      const meta = CONSULTATION_STATUS_META[c.status];
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setSelectedConsultCode(c.trackingCode);
                            setNotice(null);
                            setPanelError(null);
                          }}
                          className={`w-full text-right p-4 transition-colors cursor-pointer space-y-1.5 ${
                            isSelected ? 'bg-[#F1F5F3]' : 'hover:bg-[#FAF7F2]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono-code font-bold text-[#557568]">
                              {c.trackingCode}
                            </span>
                            <span className={`font-semibold ${meta.colorClass}`}>
                              {meta.label}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#292D2B]">{c.patientName}</p>
                          <p className="text-xs text-[#535955] line-clamp-1">{c.topic}</p>
                          <div className="flex items-center justify-between text-[11px] text-[#737873] pt-1">
                            <span className="tabular-nums">{toPersianDigits(c.patientMobile)}</span>
                            <span className="inline-flex items-center gap-1">
                              <Paperclip className="w-3 h-3" />
                              {toPersianDigits(c.attachments.length)} مدرک
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Active Consultation Thread & Reply Panel */}
                  {activeConsultation && (
                    <div className="xl:col-span-7 bg-white border border-[#E8E4DE] rounded-2xl p-5 space-y-5">
                      <div className="pb-4 border-b border-[#E8E4DE] flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono-code font-bold text-[#557568]">
                              {activeConsultation.trackingCode}
                            </span>
                            <span className="text-[#737873]">·</span>
                            <span
                              className={`font-semibold ${
                                CONSULTATION_STATUS_META[activeConsultation.status].colorClass
                              }`}
                            >
                              {CONSULTATION_STATUS_META[activeConsultation.status].label}
                            </span>
                          </div>
                          <h2 className="text-base font-bold text-[#292D2B] mt-1">
                            {activeConsultation.topic}
                          </h2>
                          <p className="text-xs text-[#535955] mt-1 tabular-nums">
                            مراجعه‌کننده: <strong>{activeConsultation.patientName}</strong> · همراه:{' '}
                            <span dir="ltr">{activeConsultation.patientMobile}</span>
                          </p>
                        </div>
                      </div>

                      {/* Attachments List */}
                      {activeConsultation.attachments.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-xs font-bold text-[#292D2B] flex items-center gap-1.5">
                            <FileText className="w-4 h-4 text-[#557568]" />
                            مدارک پزشکی پیوست‌شده ({toPersianDigits(activeConsultation.attachments.length)})
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {activeConsultation.attachments.map((att) => (
                              <div
                                key={att.id}
                                className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE] flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-[#292D2B] truncate">
                                    {att.originalName}
                                  </p>
                                  <p className="text-[11px] text-[#737873] tabular-nums">
                                    {toPersianDigits(Math.max(1, Math.round(att.sizeBytes / 1024)))} کیلوبایت
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={downloadingAttId === att.id}
                                  onClick={() =>
                                    handleAdminDownloadAttachment(
                                      activeConsultation.trackingCode,
                                      att.id,
                                      att.originalName
                                    )
                                  }
                                  className="min-h-[34px] px-3 rounded-lg bg-white border border-[#D8D3CB] hover:border-[#557568] text-[#557568] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  {downloadingAttId === att.id ? '...' : 'دریافت'}
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Message Thread */}
                      <div className="space-y-3 max-h-[340px] overflow-y-auto pl-1">
                        {activeConsultation.messages.map((msg) => {
                          const isPatient = msg.senderRole === 'patient';
                          return (
                            <div
                              key={msg.id}
                              className={`p-3.5 rounded-2xl border text-xs leading-6 ${
                                isPatient
                                  ? 'bg-[#FAF7F2] border-[#E8E4DE] text-[#292D2B]'
                                  : 'bg-[#F1F5F3] border-[#D4E0DA] text-[#292D2B]'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] text-[#737873] mb-1.5">
                                <strong className={isPatient ? 'text-[#292D2B]' : 'text-[#557568]'}>
                                  {msg.senderName} ({isPatient ? 'بیمار' : 'مطب / پزشک'})
                                </strong>
                                <span className="font-mono-code">{msg.createdAt}</span>
                              </div>
                              <p className="whitespace-pre-wrap">{msg.body}</p>
                            </div>
                          );
                        })}
                      </div>

                      {/* Doctor / Secretary Reply Form */}
                      {can('consultations:reply') && (
                        <form
                          onSubmit={handleConsultationReply}
                          className="pt-4 border-t border-[#E8E4DE] space-y-3"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <label
                              htmlFor="admin-consult-reply"
                              className="text-xs font-bold text-[#292D2B]"
                            >
                              ثبت پاسخ پزشک / راهنمایی مطب
                            </label>
                            <select
                              value={replyTargetStatus}
                              onChange={(e) =>
                                setReplyTargetStatus(e.target.value as ConsultationStatus)
                              }
                              className="min-h-[38px] px-3 rounded-xl border border-[#D8D3CB] text-xs bg-white"
                            >
                              <option value="answered">تغییر وضعیت به: پاسخ داده شده</option>
                              <option value="needs_info">تغییر وضعیت به: نیاز به اطلاعات تکمیلی</option>
                              <option value="under_review">تغییر وضعیت به: در حال بررسی</option>
                              <option value="closed">تغییر وضعیت به: بسته‌شده</option>
                            </select>
                          </div>
                          <textarea
                            id="admin-consult-reply"
                            rows={4}
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            placeholder="پاسخ کارشناسی پزشک، درخواست مدارک تکمیلی یا توصیه برای مراجعه حضوری را اینجا بنویسید..."
                            className="w-full p-3.5 rounded-xl border border-[#D8D3CB] text-xs leading-6"
                          />
                          <button
                            type="submit"
                            disabled={busy}
                            className="min-h-[44px] px-5 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {busy ? 'در حال ثبت پاسخ...' : 'ارسال پاسخ و به‌روزرسانی وضعیت'}
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: PATIENTS */}
          {tab === 'patients' && (
            <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-[#E8E4DE]">
                <input
                  type="text"
                  value={patientSearch}
                  onChange={(e) => setPatientSearch(e.target.value)}
                  placeholder="جست‌وجو در پرونده بیماران با نام یا شماره همراه..."
                  className="w-full max-w-md min-h-[40px] px-3.5 rounded-xl border border-[#D8D3CB] text-xs"
                />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-[#FAF7F2] text-[#737873] border-b border-[#E8E4DE]">
                    <tr>
                      <th className="py-3 px-4">نام بیمار</th>
                      <th className="py-3 px-4">شماره همراه</th>
                      <th className="py-3 px-4">نوبت آینده / گذشته</th>
                      <th className="py-3 px-4">اتصال بله</th>
                      <th className="py-3 px-4">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8E4DE]">
                    {patients.map((p) => (
                      <tr key={p.id} className="hover:bg-[#FAF7F2]">
                        <td className="py-3 px-4 font-semibold text-[#292D2B]">{p.fullName}</td>
                        <td className="py-3 px-4 tabular-nums text-[#535955]">
                          {toPersianDigits(p.mobile)}
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          {toPersianDigits(p.upcomingCount)} آینده · {toPersianDigits(p.pastCount)} گذشته
                        </td>
                        <td className="py-3 px-4">
                          {p.baleConnected ? (
                            <span className="text-[#557568] font-semibold">
                              متصل ({p.baleChatMasked})
                            </span>
                          ) : (
                            <span className="text-[#737873]">بدون اتصال</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {p.baleConnected && can('bale:manage') && (
                            <button
                              type="button"
                              onClick={async () => {
                                await api.adminUnlinkBale(p.id);
                                setNotice('اتصال بله بیمار قطع شد.');
                                loadWorkspaceData();
                              }}
                              className="text-[#B85252] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Unlink className="w-3.5 h-3.5" />
                              قطع اتصال
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 6: BALE CONSOLE & OUTBOX */}
          {tab === 'bale' && baleSummary && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4">
                  <p className="text-xs text-[#737873]">وضعیت بازوی بله</p>
                  <p className="text-sm font-bold text-[#557568] mt-1">
                    {baleSummary.botMode === 'live' ? 'متصل به سرور بله' : 'حالت آزمایشی (Sandbox)'}
                  </p>
                  <p className="text-[11px] text-[#737873] font-mono-code mt-1">
                    @{baleSummary.botUsername}
                  </p>
                </div>
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4">
                  <p className="text-xs text-[#737873]">متصل / بدون اتصال</p>
                  <p className="text-xl font-bold text-[#292D2B] mt-1 tabular-nums">
                    {toPersianDigits(baleSummary.connectedPatients)} /{' '}
                    {toPersianDigits(baleSummary.unconnectedPatients)}
                  </p>
                </div>
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4">
                  <p className="text-xs text-[#737873]">پیام‌های ارسال‌شده</p>
                  <p className="text-xl font-bold text-[#43866B] mt-1 tabular-nums">
                    {toPersianDigits(baleSummary.sentMessages)}
                  </p>
                </div>
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-4">
                  <p className="text-xs text-[#737873]">ناموفق / در صف</p>
                  <p className="text-xl font-bold text-[#B85252] mt-1 tabular-nums">
                    {toPersianDigits(baleSummary.failedMessages)} /{' '}
                    {toPersianDigits(baleSummary.queuedMessages)}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-[#E8E4DE]">
                  <h2 className="text-sm font-bold text-[#292D2B]">صف پیام‌های Outbox و گزارش خطاها</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead className="bg-[#FAF7F2] text-[#737873] border-b border-[#E8E4DE]">
                      <tr>
                        <th className="py-3 px-4">شناسه</th>
                        <th className="py-3 px-4">بیمار</th>
                        <th className="py-3 px-4">نوع و متن پیام</th>
                        <th className="py-3 px-4">وضعیت</th>
                        <th className="py-3 px-4">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8E4DE]">
                      {baleMessages.map((m) => (
                        <tr key={m.id} className="hover:bg-[#FAF7F2]">
                          <td className="py-3 px-4 font-mono-code font-semibold">{m.trackingRef}</td>
                          <td className="py-3 px-4 font-medium text-[#292D2B]">{m.patientName}</td>
                          <td className="py-3 px-4 max-w-md">
                            <p className="text-[#292D2B]">{m.bodyPreview}</p>
                            {m.lastError && <p className="text-[#B85252] mt-1">{m.lastError}</p>}
                          </td>
                          <td className="py-3 px-4 font-semibold">
                            {m.status === 'failed' ? (
                              <span className="text-[#B85252]">ناموفق ({toPersianDigits(m.attempts)})</span>
                            ) : m.status === 'sandbox_sent' ? (
                              <span className="text-[#557568]">ثبت‌شده (آزمایشی)</span>
                            ) : m.status === 'sent' ? (
                              <span className="text-[#43866B]">ارسال‌شده</span>
                            ) : (
                              <span className="text-[#B57F2D]">در صف</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {m.status === 'failed' && can('bale:manage') && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleRetryMessage(m.id)}
                                className="text-[#557568] hover:underline font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" />
                                تلاش مجدد
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: SETTINGS & AUDIT LOGS (RBAC PROTECTED) */}
          {tab === 'settings' && (
            <div className="space-y-6">
              {!can('settings:write') ? (
                <div className="bg-white border border-[#E8E4DE] rounded-2xl p-8 text-center space-y-2">
                  <Shield className="w-8 h-8 text-[#B57F2D] mx-auto" />
                  <p className="text-sm font-bold text-[#292D2B]">محدودیت سطح دسترسی نقش منشی</p>
                  <p className="text-xs text-[#535955]">
                    تنظیمات حساس مطب و گزارش‌های امنیتی تنها برای نقش‌های «مدیر اصلی» و «پزشک»
                    در دسترس است.
                  </p>
                </div>
              ) : (
                <>
                  <form
                    onSubmit={handleSaveSettings}
                    className="bg-white border border-[#E8E4DE] rounded-2xl p-6 space-y-4"
                  >
                    <h2 className="text-base font-bold text-[#292D2B] pb-3 border-b border-[#E8E4DE]">
                      تنظیمات پروفایل پزشک، مطب و قوانین رزرو
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <div>
                        <label className="block font-semibold mb-1">نام کامل پزشک</label>
                        <input
                          type="text"
                          value={settingsForm.fullName}
                          onChange={(e) => setSettingsForm({ ...settingsForm, fullName: e.target.value })}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">تخصص</label>
                        <input
                          type="text"
                          value={settingsForm.specialty}
                          onChange={(e) => setSettingsForm({ ...settingsForm, specialty: e.target.value })}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">شماره نظام پزشکی</label>
                        <input
                          type="text"
                          value={settingsForm.medicalCouncilCode}
                          onChange={(e) =>
                            setSettingsForm({ ...settingsForm, medicalCouncilCode: e.target.value })
                          }
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">نام مطب</label>
                        <input
                          type="text"
                          value={settingsForm.clinicName}
                          onChange={(e) => setSettingsForm({ ...settingsForm, clinicName: e.target.value })}
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block font-semibold mb-1">نشانی مطب</label>
                        <input
                          type="text"
                          value={settingsForm.clinicAddress}
                          onChange={(e) =>
                            setSettingsForm({ ...settingsForm, clinicAddress: e.target.value })
                          }
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">تلفن مطب</label>
                        <input
                          type="text"
                          value={settingsForm.clinicPhone}
                          onChange={(e) =>
                            setSettingsForm({ ...settingsForm, clinicPhone: e.target.value })
                          }
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB]"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">مهلت لغو آنلاین (ساعت)</label>
                        <input
                          type="number"
                          min={0}
                          max={72}
                          value={settingsForm.cancellationHoursLimit}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              cancellationHoursLimit: Number(e.target.value),
                            })
                          }
                          className="w-full min-h-[42px] px-3 rounded-xl border border-[#D8D3CB] tabular-nums"
                        />
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!settingsForm.isSampleProfile}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, isSampleProfile: !e.target.checked })
                        }
                        className="accent-[#557568]"
                      />
                      <span>اطلاعات واقعی پزشک و مطب وارد شده است (حذف برچسب پروفایل نمونه)</span>
                    </label>

                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[44px] px-6 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      ذخیره تنظیمات مطب
                    </button>
                  </form>

                  {/* Audit Log Table */}
                  <div className="bg-white border border-[#E8E4DE] rounded-2xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-[#E8E4DE] flex items-center justify-between">
                      <h3 className="text-sm font-bold text-[#292D2B]">گزارش ممیزی و رویدادهای امنیتی (Audit Log)</h3>
                      <a
                        href="/api/v1/openapi"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-[#557568] hover:underline"
                      >
                        مشاهده مستند OpenAPI
                      </a>
                    </div>
                    <div className="overflow-x-auto max-h-72">
                      <table className="w-full text-xs text-right">
                        <thead className="bg-[#FAF7F2] text-[#737873] border-b border-[#E8E4DE]">
                          <tr>
                            <th className="py-2.5 px-4">نقش و کاربر</th>
                            <th className="py-2.5 px-4">عملیات</th>
                            <th className="py-2.5 px-4">جزئیات</th>
                            <th className="py-2.5 px-4">زمان ثبت</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E8E4DE]">
                          {auditLogs.map((l) => (
                            <tr key={l.id}>
                              <td className="py-2.5 px-4 font-medium text-[#292D2B]">
                                {l.actorName} ({l.actorRole})
                              </td>
                              <td className="py-2.5 px-4 font-mono-code text-[#557568]">{l.action}</td>
                              <td className="py-2.5 px-4 text-[#535955]">{l.details}</td>
                              <td className="py-2.5 px-4 font-mono-code text-[#737873]">{l.createdAt}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
