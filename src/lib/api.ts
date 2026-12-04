import type {
  AdminDashboardStats,
  AdminSlot,
  AdminUserSummary,
  AppointmentRecord,
  AuditLogItem,
  AvailabilityDay,
  BaleMessageItem,
  BookingChannel,
  ConsultationRecord,
  ConsultationStatus,
  DoctorProfile,
  PatientDirectoryItem,
  PaymentMethod,
  ScheduleException,
  WorkingHourRule,
} from '../shared/types';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Keep admin Bearer token strictly in JS memory (never localStorage or sessionStorage)
let adminBearerToken: string | null = null;

export function setAdminToken(token: string | null): void {
  adminBearerToken = token;
}

export function getAdminToken(): string | null {
  return adminBearerToken;
}

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    auth?: boolean;
    headers?: Record<string, string>;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.auth && adminBearerToken) {
    headers.Authorization = `Bearer ${adminBearerToken}`;
  }

  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'ارتباط با سرور برقرار نشد. لطفاً اتصال اینترنت خود را بررسی کنید.');
  }

  const payload = (await response.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok) {
    throw new ApiError(
      response.status,
      payload?.error?.code || 'REQUEST_FAILED',
      payload?.error?.message || 'خطایی در ارتباط با سرور رخ داد.'
    );
  }

  return payload?.data as T;
}

export const api = {
  getDoctor(): Promise<DoctorProfile> {
    return requestJson<DoctorProfile>('/doctor');
  },

  getAvailability(from?: string, to?: string): Promise<{ days: AvailabilityDay[] }> {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ days: AvailabilityDay[] }>(`/availability${suffix}`);
  },

  holdSlot(slotId: number): Promise<{
    slotId: number;
    holdToken: string;
    expiresAt: string;
    slotDate: string;
    startTime: string;
    endTime: string;
  }> {
    return requestJson('/appointments/hold', { method: 'POST', body: { slotId } });
  },

  createAppointment(
    payload: {
      slotId: number;
      serviceId: number;
      fullName: string;
      mobile: string;
      notes?: string;
      paymentMethod: PaymentMethod;
      channel: BookingChannel;
      privacyAccepted: boolean;
      rulesAccepted: boolean;
      baleConsentRequested?: boolean;
      holdToken?: string;
      baleUserId?: string;
      baleChatId?: string;
      baleUsername?: string;
    },
    idempotencyKey: string
  ): Promise<{
    appointment: AppointmentRecord;
    paymentSession?: {
      authorityToken: string;
      amountToman: number;
      mode: 'live' | 'sandbox';
    };
    replayed: boolean;
  }> {
    return requestJson('/appointments', {
      method: 'POST',
      body: payload,
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  },

  verifyOnlinePayment(payload: {
    authorityToken: string;
    outcome: 'success' | 'failed';
    reason?: string;
  }): Promise<{ appointment: AppointmentRecord; paymentStatus: 'paid' | 'failed' }> {
    return requestJson('/payments/verify', { method: 'POST', body: payload });
  },

  getAppointmentByCode(code: string): Promise<AppointmentRecord> {
    return requestJson(`/appointments/${encodeURIComponent(code)}`);
  },

  getMyAppointments(params: {
    mobile?: string;
    code?: string;
    baleUserId?: string;
  }): Promise<{ upcoming: AppointmentRecord[]; past: AppointmentRecord[] }> {
    const qs = new URLSearchParams();
    if (params.mobile) qs.set('mobile', params.mobile);
    if (params.code) qs.set('code', params.code);
    if (params.baleUserId) qs.set('baleUserId', params.baleUserId);
    return requestJson(`/patients/me/appointments?${qs.toString()}`);
  },

  cancelAppointment(
    code: string,
    payload: { mobile?: string; reason?: string }
  ): Promise<AppointmentRecord> {
    return requestJson(`/appointments/${encodeURIComponent(code)}/cancel`, {
      method: 'POST',
      body: payload,
    });
  },

  rescheduleAppointment(
    code: string,
    payload: { newSlotId: number; mobile?: string }
  ): Promise<AppointmentRecord> {
    return requestJson(`/appointments/${encodeURIComponent(code)}/reschedule`, {
      method: 'POST',
      body: payload,
    });
  },

  startBaleLink(payload: { mobile: string; fullName?: string }): Promise<{
    oneTimeCode: string;
    expiresAt: string;
    botDeepLink: string;
    botUsername: string;
    mode: 'live' | 'sandbox';
  }> {
    return requestJson('/bale/link/start', { method: 'POST', body: payload });
  },

  completeBaleLink(payload: {
    oneTimeCode: string;
    consentGranted: boolean;
    baleUserId?: string;
    baleChatId?: string;
    baleUsername?: string;
  }): Promise<{ connected: boolean; patientId: number; baleChatMasked: string | null }> {
    return requestJson('/bale/link/complete', { method: 'POST', body: payload });
  },

  getBaleLinkStatus(mobile: string): Promise<{
    connected: boolean;
    consentGranted: boolean;
    baleChatMasked: string | null;
    linkedAt: string | null;
  }> {
    return requestJson(`/bale/link/status?mobile=${encodeURIComponent(mobile)}`);
  },

  unlinkBaleAccount(mobile: string): Promise<{ unlinked: boolean }> {
    return requestJson(`/bale/link?mobile=${encodeURIComponent(mobile)}`, { method: 'DELETE' });
  },

  authBaleMiniApp(initData: string): Promise<{
    authenticated: boolean;
    mode: 'live_verified' | 'sandbox';
    baleUser: {
      baleUserId: string;
      baleChatId: string;
      displayName: string;
      username: string;
    };
    linkedPatient: {
      id: number;
      fullName: string;
      mobile: string;
      consentGranted: boolean;
    } | null;
  }> {
    return requestJson('/bale/miniapp/auth', { method: 'POST', body: { initData } });
  },

  // Admin Auth
  getAdminAuthStatus(): Promise<{ needsSetup: boolean; envConfigured: boolean }> {
    return requestJson('/admin/auth/status');
  },

  bootstrapAdmin(payload: {
    adminPassword: string;
    doctorPassword?: string;
    secretaryPassword?: string;
  }): Promise<{ token: string; user: AdminUserSummary }> {
    return requestJson('/admin/auth/bootstrap', { method: 'POST', body: payload });
  },

  loginAdmin(payload: {
    username: string;
    password: string;
  }): Promise<{ token: string; user: AdminUserSummary }> {
    return requestJson('/admin/auth/login', { method: 'POST', body: payload });
  },

  logoutAdmin(): Promise<{ loggedOut: boolean }> {
    return requestJson('/admin/auth/logout', { method: 'POST', auth: true });
  },

  // Admin Protected
  getAdminDashboard(): Promise<AdminDashboardStats> {
    return requestJson('/admin/dashboard', { auth: true });
  },

  getAdminSchedules(from?: string, to?: string): Promise<{
    workingHours: WorkingHourRule[];
    exceptions: ScheduleException[];
    slots: AdminSlot[];
  }> {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/admin/schedules${suffix}`, { auth: true });
  },

  saveAdminSchedules(payload: {
    workingHours?: WorkingHourRule[];
    exception?: {
      exceptionDate: string;
      isClosed: boolean;
      customStartTime?: string | null;
      customEndTime?: string | null;
      reason: string;
    };
  }): Promise<{
    workingHours: WorkingHourRule[];
    exceptions: ScheduleException[];
    slots: AdminSlot[];
  }> {
    return requestJson('/admin/schedules', { method: 'POST', body: payload, auth: true });
  },

  generateAdminSlots(payload: {
    fromDate: string;
    toDate: string;
  }): Promise<{ createdCount: number; slotIds: number[] }> {
    return requestJson('/admin/schedules/generate', { method: 'POST', body: payload, auth: true });
  },

  approveAdminSlots(slotIds: number[]): Promise<{ approvedCount: number }> {
    return requestJson('/admin/schedules/approve', { method: 'POST', body: { slotIds }, auth: true });
  },

  publishAdminSlots(
    slotIds: number[],
    notes?: string
  ): Promise<{ publishedCount: number; publicationId: number | null }> {
    return requestJson('/admin/schedules/publish', {
      method: 'POST',
      body: { slotIds, notes },
      auth: true,
    });
  },

  blockAdminSlot(slotId: number, reason: string, unblock = false): Promise<{ updated: boolean }> {
    return requestJson(`/admin/schedules/slots/${slotId}/block`, {
      method: 'POST',
      body: { reason, unblock },
      auth: true,
    });
  },

  editAdminSlot(
    slotId: number,
    payload: { startTime: string; endTime: string; reason: string }
  ): Promise<{ updated: boolean }> {
    return requestJson(`/admin/schedules/slots/${slotId}`, {
      method: 'PATCH',
      body: payload,
      auth: true,
    });
  },

  getAdminAppointments(params: {
    status?: string;
    q?: string;
  }): Promise<{ appointments: AppointmentRecord[] }> {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.q) qs.set('q', params.q);
    return requestJson(`/admin/appointments?${qs.toString()}`, { auth: true });
  },

  updateAdminAppointmentStatus(
    code: string,
    status: string,
    reason?: string
  ): Promise<AppointmentRecord> {
    return requestJson(`/admin/appointments/${encodeURIComponent(code)}/status`, {
      method: 'PATCH',
      body: { status, reason },
      auth: true,
    });
  },

  getAdminPatients(q?: string): Promise<{ patients: PatientDirectoryItem[] }> {
    const qs = q ? `?q=${encodeURIComponent(q)}` : '';
    return requestJson(`/admin/patients${qs}`, { auth: true });
  },

  getAdminBaleDashboard(): Promise<{
    botMode: 'live' | 'sandbox';
    botUsername: string;
    webhookSecretConfigured: boolean;
    connectedPatients: number;
    unconnectedPatients: number;
    sentMessages: number;
    queuedMessages: number;
    failedMessages: number;
    webhookEventsProcessed: number;
  }> {
    return requestJson('/admin/bale/dashboard', { auth: true });
  },

  getAdminBaleMessages(): Promise<{ messages: BaleMessageItem[] }> {
    return requestJson('/admin/bale/messages', { auth: true });
  },

  retryAdminBaleMessage(id: number): Promise<{ retried: boolean }> {
    return requestJson(`/admin/bale/messages/${id}/retry`, { method: 'POST', auth: true });
  },

  adminUnlinkBale(patientId: number): Promise<{ unlinked: boolean }> {
    return requestJson(`/admin/bale/unlink/${patientId}`, { method: 'POST', auth: true });
  },

  updateAdminSettings(payload: Partial<DoctorProfile>): Promise<DoctorProfile> {
    return requestJson('/admin/settings', { method: 'PATCH', body: payload, auth: true });
  },

  getAdminAuditLogs(): Promise<{ logs: AuditLogItem[] }> {
    return requestJson('/admin/audit-logs', { auth: true });
  },

  // Online Consultations (Patient & Admin)
  createConsultation(payload: {
    fullName: string;
    mobile: string;
    topic: string;
    description: string;
    emergencyAck: boolean;
    baleConsentRequested?: boolean;
    attachments?: Array<{ filename: string; mimeType: string; contentBase64: string }>;
  }): Promise<ConsultationRecord> {
    return requestJson('/consultations', { method: 'POST', body: payload });
  },

  lookupConsultation(payload: { trackingCode: string; mobile: string }): Promise<ConsultationRecord> {
    return requestJson('/consultations/lookup', { method: 'POST', body: payload });
  },

  listConsultationsByMobile(mobile: string): Promise<{ consultations: ConsultationRecord[] }> {
    return requestJson('/consultations/by-mobile', { method: 'POST', body: { mobile } });
  },

  addConsultationMessage(
    code: string,
    payload: {
      mobile: string;
      body: string;
      attachments?: Array<{ filename: string; mimeType: string; contentBase64: string }>;
    }
  ): Promise<ConsultationRecord> {
    return requestJson(`/consultations/${encodeURIComponent(code)}/messages`, {
      method: 'POST',
      body: payload,
    });
  },

  async downloadConsultationAttachment(
    code: string,
    attachmentId: number,
    options: { mobile?: string; asAdmin?: boolean }
  ): Promise<Blob> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.asAdmin && adminBearerToken) {
      headers.Authorization = `Bearer ${adminBearerToken}`;
    }
    const res = await fetch(
      `/api/v1/consultations/${encodeURIComponent(code)}/attachments/${attachmentId}/download`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ mobile: options.mobile }),
      }
    );
    if (!res.ok) {
      const errJson = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new ApiError(
        res.status,
        'DOWNLOAD_FAILED',
        errJson?.error?.message || 'امکان دریافت این مدرک وجود ندارد.'
      );
    }
    return res.blob();
  },

  getAdminConsultations(params: {
    status?: string;
    q?: string;
  }): Promise<{ consultations: ConsultationRecord[] }> {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.q) qs.set('q', params.q);
    return requestJson(`/admin/consultations?${qs.toString()}`, { auth: true });
  },

  replyAdminConsultation(
    code: string,
    payload: { replyText: string; status: ConsultationStatus }
  ): Promise<ConsultationRecord> {
    return requestJson(`/admin/consultations/${encodeURIComponent(code)}/reply`, {
      method: 'POST',
      body: payload,
      auth: true,
    });
  },
};
