import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AdminRole } from '../src/shared/types';
import {
  approveScheduleSlots,
  blockScheduleSlot,
  cancelAppointment,
  completeBaleLink,
  createAppointment,
  DomainError,
  editScheduleSlotTime,
  generateScheduleSlots,
  getAdminDashboardStats,
  getAdminSchedules,
  getAppointmentByCode,
  getBaleLinkStatus,
  getDoctorProfile,
  getPatientAppointments,
  getPublicAvailability,
  holdSlot,
  processBaleWebhookEvent,
  processOutboxQueue,
  publishScheduleSlots,
  rescheduleAppointment,
  saveWorkingHoursAndExceptions,
  startBaleLink,
  unlinkBaleAccount,
  verifyOnlinePayment,
} from './bookingEngine';
import {
  addPatientConsultationMessage,
  createConsultation,
  getConsultationAttachmentFile,
  listAdminConsultations,
  listPatientConsultationsByMobile,
  lookupConsultation,
  replyToConsultation,
} from './consultationEngine';
import { withTransaction } from './db';
import {
  checkRateLimit,
  createAdminSession,
  getAdminBootstrapStatus,
  getAdminSession,
  getEnvPasscodeForRole,
  hashPassword,
  hasPermission,
  maskIdentifier,
  revokeAdminSession,
  sanitizeText,
  timingSafeStringEqual,
  verifyBaleMiniAppInitData,
  verifyPassword,
  type ActiveSession,
} from './security';

interface AuthedRequest extends Request {
  adminSession?: ActiveSession;
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function rateLimitMiddleware(bucket: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${bucket}:${getClientIp(req)}`;
    if (!checkRateLimit(key, maxRequests, windowMs)) {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'تعداد درخواست‌های شما بیش از حد مجاز است. لطفاً کمی بعد دوباره تلاش کنید.',
        },
      });
      return;
    }
    next();
  };
}

function requireAdmin(permission?: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const session = getAdminSession(token);
    if (!session) {
      res.status(401).json({
        error: { code: 'UNAUTHORIZED', message: 'نشست مدیریتی منقضی شده یا معتبر نیست. لطفاً دوباره وارد شوید.' },
      });
      return;
    }
    if (permission && !hasPermission(session.user.role, permission)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'نقش کاربری شما مجوز دسترسی به این بخش را ندارد.',
        },
      });
      return;
    }
    req.adminSession = session;
    next();
  };
}

export function createApiRouter(db: DatabaseSync): express.Router {
  const router = express.Router();

  // =========================================================================
  // PUBLIC CLINIC & BOOKING ENDPOINTS (/api/v1)
  // =========================================================================

  router.get('/doctor', (_req, res) => {
    const profile = getDoctorProfile(db);
    res.json({ data: profile });
  });

  router.get('/availability', (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const days = getPublicAvailability(db, from, to);
    res.json({ data: { days } });
  });

  router.post('/appointments/hold', rateLimitMiddleware('hold', 40, 60_000), (req, res) => {
    const slotId = Number(req.body?.slotId);
    if (!Number.isInteger(slotId) || slotId <= 0) {
      throw new DomainError(400, 'INVALID_SLOT_ID', 'شناسه ساعت معتبر نیست.');
    }
    const hold = holdSlot(db, slotId);
    res.status(200).json({ data: hold });
  });

  router.post('/appointments', rateLimitMiddleware('book', 30, 60_000), async (req, res) => {
    const headerIdemp =
      typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined;
    const body = req.body ?? {};
    const result = createAppointment(db, {
      slotId: Number(body.slotId),
      serviceId: Number(body.serviceId),
      fullName: String(body.fullName ?? ''),
      mobile: String(body.mobile ?? ''),
      notes: typeof body.notes === 'string' ? body.notes : undefined,
      paymentMethod: body.paymentMethod === 'online' ? 'online' : 'in_person',
      channel: body.channel === 'bale_miniapp' ? 'bale_miniapp' : 'website',
      privacyAccepted: Boolean(body.privacyAccepted),
      rulesAccepted: Boolean(body.rulesAccepted),
      baleConsentRequested:
        typeof body.baleConsentRequested === 'boolean' ? body.baleConsentRequested : undefined,
      holdToken: typeof body.holdToken === 'string' ? body.holdToken : undefined,
      idempotencyKey: headerIdemp || (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined),
      baleUserId: typeof body.baleUserId === 'string' ? body.baleUserId : undefined,
      baleChatId: typeof body.baleChatId === 'string' ? body.baleChatId : undefined,
      baleUsername: typeof body.baleUsername === 'string' ? body.baleUsername : undefined,
    });

    // Fire outbox processor asynchronously without ever blocking booking confirmation
    processOutboxQueue(db).catch(() => {});

    res.status(result.replayed ? 200 : 201).json({ data: result });
  });

  router.post('/payments/verify', rateLimitMiddleware('pay_verify', 30, 60_000), async (req, res) => {
    const authorityToken = sanitizeText(req.body?.authorityToken, 120);
    const outcome = req.body?.outcome === 'success' ? 'success' : 'failed';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    if (!authorityToken) {
      throw new DomainError(400, 'INVALID_AUTHORITY', 'توکن تراکنش پرداخت معتبر نیست.');
    }
    const verified = verifyOnlinePayment(db, { authorityToken, outcome, reason });
    processOutboxQueue(db).catch(() => {});
    res.json({ data: verified });
  });

  router.get('/appointments/:code', (req, res) => {
    const appt = getAppointmentByCode(db, req.params.code);
    if (!appt) {
      throw new DomainError(404, 'APPOINTMENT_NOT_FOUND', 'نوبتی با این کد پیگیری یافت نشد.');
    }
    res.json({ data: appt });
  });

  router.post('/appointments/:code/cancel', rateLimitMiddleware('cancel', 20, 60_000), async (req, res) => {
    const appt = cancelAppointment(db, {
      trackingCode: req.params.code,
      mobile: typeof req.body?.mobile === 'string' ? req.body.mobile : undefined,
      reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
    });
    processOutboxQueue(db).catch(() => {});
    res.json({ data: appt });
  });

  router.post('/appointments/:code/reschedule', rateLimitMiddleware('reschedule', 20, 60_000), async (req, res) => {
    const newSlotId = Number(req.body?.newSlotId);
    if (!Number.isInteger(newSlotId) || newSlotId <= 0) {
      throw new DomainError(400, 'INVALID_SLOT_ID', 'ساعت جدید انتخاب‌شده معتبر نیست.');
    }
    const appt = rescheduleAppointment(db, {
      trackingCode: req.params.code,
      newSlotId,
      mobile: typeof req.body?.mobile === 'string' ? req.body.mobile : undefined,
    });
    processOutboxQueue(db).catch(() => {});
    res.json({ data: appt });
  });

  router.get('/patients/me/appointments', (req, res) => {
    const mobile = typeof req.query.mobile === 'string' ? req.query.mobile : undefined;
    const trackingCode = typeof req.query.code === 'string' ? req.query.code : undefined;
    const baleUserId = typeof req.query.baleUserId === 'string' ? req.query.baleUserId : undefined;

    if (!mobile && !trackingCode && !baleUserId) {
      throw new DomainError(400, 'LOOKUP_REQUIRED', 'لطفاً شماره همراه یا کد پیگیری نوبت را وارد کنید.');
    }
    const result = getPatientAppointments(db, { mobile, trackingCode, baleUserId });
    res.json({ data: result });
  });

  // =========================================================================
  // ONLINE CONSULTATION & SECURE DOCUMENT UPLOAD ENDPOINTS (/api/v1/consultations)
  // =========================================================================

  router.post('/consultations', rateLimitMiddleware('consult_create', 15, 60_000), async (req, res) => {
    const body = req.body ?? {};
    const record = createConsultation(db, {
      fullName: String(body.fullName ?? ''),
      mobile: String(body.mobile ?? ''),
      topic: String(body.topic ?? ''),
      description: String(body.description ?? ''),
      emergencyAck: Boolean(body.emergencyAck),
      baleConsentRequested:
        typeof body.baleConsentRequested === 'boolean' ? body.baleConsentRequested : undefined,
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
    });
    processOutboxQueue(db).catch(() => {});
    res.status(201).json({ data: record });
  });

  router.post('/consultations/lookup', rateLimitMiddleware('consult_lookup', 30, 60_000), (req, res) => {
    const trackingCode = String(req.body?.trackingCode ?? '');
    const mobile = String(req.body?.mobile ?? '');
    const record = lookupConsultation(db, { trackingCode, mobile });
    res.json({ data: record });
  });

  router.post('/consultations/by-mobile', rateLimitMiddleware('consult_lookup', 30, 60_000), (req, res) => {
    const mobile = String(req.body?.mobile ?? '');
    const list = listPatientConsultationsByMobile(db, mobile);
    res.json({ data: { consultations: list } });
  });

  router.post('/consultations/:code/messages', rateLimitMiddleware('consult_msg', 20, 60_000), (req, res) => {
    const body = req.body ?? {};
    const updated = addPatientConsultationMessage(db, {
      trackingCode: req.params.code,
      mobile: String(body.mobile ?? ''),
      body: String(body.body ?? ''),
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
    });
    res.json({ data: updated });
  });

  router.post(
    '/consultations/:code/attachments/:attachmentId/download',
    rateLimitMiddleware('consult_dl', 40, 60_000),
    (req, res) => {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
      const session = getAdminSession(token);
      const isAdmin = Boolean(session && hasPermission(session.user.role, 'consultations:read'));

      const fileInfo = getConsultationAttachmentFile(db, {
        trackingCode: req.params.code,
        attachmentId: Number(req.params.attachmentId),
        isAdmin,
        mobile: typeof req.body?.mobile === 'string' ? req.body.mobile : undefined,
      });

      res.setHeader('Content-Type', fileInfo.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(fileInfo.originalName)}`
      );
      res.sendFile(fileInfo.filePath);
    }
  );

  // =========================================================================
  // BALE ACCOUNT LINKING, MINI APP AUTH & WEBHOOK
  // =========================================================================

  router.post('/bale/link/start', rateLimitMiddleware('bale_link', 20, 60_000), (req, res) => {
    const mobile = String(req.body?.mobile ?? '');
    const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName : undefined;
    const started = startBaleLink(db, { mobile, fullName });
    res.json({ data: started });
  });

  router.post('/bale/link/complete', rateLimitMiddleware('bale_link', 20, 60_000), async (req, res) => {
    const oneTimeCode = String(req.body?.oneTimeCode ?? '');
    const consentGranted = Boolean(req.body?.consentGranted ?? true);
    const botLive = Boolean(process.env.BALE_BOT_TOKEN?.trim());

    // In live mode, completing a link must happen via verified Bale webhook or server-verified Mini App session.
    // In sandbox preview mode (no BALE_BOT_TOKEN set), allow completing the 1-time code cleanly with a sandbox Bale ID.
    let baleUserId = sanitizeText(req.body?.baleUserId, 64);
    let baleChatId = sanitizeText(req.body?.baleChatId, 64);
    if (botLive && !req.body?.initData) {
      throw new DomainError(
        403,
        'BALE_VERIFICATION_REQUIRED',
        'در حالت عملیاتی، تکمیل اتصال بله تنها از طریق بازوی رسمی بله انجام می‌شود.'
      );
    }
    if (req.body?.initData) {
      const verified = verifyBaleMiniAppInitData(String(req.body.initData));
      if (!verified) {
        throw new DomainError(401, 'INVALID_BALE_INIT_DATA', 'امضای داده‌های مینی‌اپ بله نامعتبر است.');
      }
      baleUserId = verified.baleUserId;
      baleChatId = verified.baleChatId;
    } else {
      baleUserId = baleUserId || `bale_sandbox_${Date.now()}`;
      baleChatId = baleChatId || `chat_${baleUserId}`;
    }

    const result = completeBaleLink(db, {
      oneTimeCode,
      baleUserId,
      baleChatId,
      baleUsername: typeof req.body?.baleUsername === 'string' ? req.body.baleUsername : 'bale_user',
      consentGranted,
    });
    processOutboxQueue(db).catch(() => {});
    res.json({ data: result });
  });

  router.get('/bale/link/status', (req, res) => {
    const mobile = typeof req.query.mobile === 'string' ? req.query.mobile : '';
    const status = getBaleLinkStatus(db, mobile);
    res.json({ data: status });
  });

  router.delete('/bale/link', (req, res) => {
    const mobile = typeof req.query.mobile === 'string' ? req.query.mobile : String(req.body?.mobile ?? '');
    const result = unlinkBaleAccount(db, { mobile });
    res.json({ data: result });
  });

  router.post('/bale/miniapp/auth', rateLimitMiddleware('miniapp_auth', 40, 60_000), (req, res) => {
    const initData = typeof req.body?.initData === 'string' ? req.body.initData : '';
    const verified = verifyBaleMiniAppInitData(initData);
    if (!verified) {
      throw new DomainError(401, 'INVALID_MINIAPP_AUTH', 'اعتبارسنجی داده‌های راه‌اندازی مینی‌اپ بله ناموفق بود.');
    }

    // Check if this Bale user is already linked to a patient record
    const existing = db
      .prepare(
        `SELECT p.id, p.full_name, p.mobile, COALESCE(pc.bale_messaging_consent, 0) AS consent
         FROM bale_users bu
         JOIN patients p ON p.id = bu.patient_id
         LEFT JOIN patient_consents pc ON pc.patient_id = p.id
         WHERE bu.bale_user_id = ? AND bu.is_active = 1`
      )
      .get(verified.baleUserId) as Record<string, unknown> | undefined;

    res.json({
      data: {
        authenticated: true,
        mode: verified.mode,
        baleUser: {
          baleUserId: verified.baleUserId,
          baleChatId: verified.baleChatId,
          displayName: `${verified.firstName} ${verified.lastName}`.trim() || 'کاربر بله',
          username: verified.username,
        },
        linkedPatient: existing
          ? {
              id: Number(existing.id),
              fullName: String(existing.full_name),
              mobile: String(existing.mobile),
              consentGranted: Number(existing.consent) === 1,
            }
          : null,
      },
    });
  });

  router.post('/bale/webhook', rateLimitMiddleware('webhook', 120, 60_000), (req, res) => {
    const expectedSecret = process.env.BALE_WEBHOOK_SECRET?.trim();
    if (expectedSecret) {
      const provided = String(req.headers['x-bale-bot-api-secret-token'] ?? '');
      if (!timingSafeStringEqual(expectedSecret, provided)) {
        res.status(401).json({ error: { code: 'INVALID_WEBHOOK_SECRET', message: 'Invalid webhook secret' } });
        return;
      }
    }
    const result = processBaleWebhookEvent(db, (req.body ?? {}) as Record<string, unknown>);
    res.json({ ok: true, data: result });
  });

  // =========================================================================
  // ADMIN AUTH & FIRST-RUN SETUP
  // =========================================================================

  router.get('/admin/auth/status', (_req, res) => {
    const status = getAdminBootstrapStatus(db);
    res.json({ data: status });
  });

  router.post('/admin/auth/bootstrap', rateLimitMiddleware('admin_auth', 10, 60_000), (req, res) => {
    const status = getAdminBootstrapStatus(db);
    if (!status.needsSetup) {
      throw new DomainError(409, 'ALREADY_CONFIGURED', 'تنظیم اولیه رمز مدیریت پیش‌تر انجام شده است.');
    }

    const adminPassword = String(req.body?.adminPassword ?? '');
    const doctorPassword = String(req.body?.doctorPassword ?? '');
    const secretaryPassword = String(req.body?.secretaryPassword ?? '');

    if (adminPassword.length < 8) {
      throw new DomainError(400, 'WEAK_PASSWORD', 'رمز عبور مدیر اصلی باید حداقل ۸ کاراکتر باشد.');
    }

    const docPass = doctorPassword.length >= 8 ? doctorPassword : adminPassword;
    const secPass = secretaryPassword.length >= 8 ? secretaryPassword : adminPassword;

    withTransaction(db, () => {
      db.prepare("UPDATE admin_users SET password_hash = ? WHERE role = 'super_admin'").run(hashPassword(adminPassword));
      db.prepare("UPDATE admin_users SET password_hash = ? WHERE role = 'doctor'").run(hashPassword(docPass));
      db.prepare("UPDATE admin_users SET password_hash = ? WHERE role = 'secretary'").run(hashPassword(secPass));
      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES ('super_admin', 'مدیر اصلی سامانه', 'bootstrap_admin_credentials', 'security', 'admin_users', 'ثبت اولیه رمز عبور نقش‌های مدیریتی با scrypt')`
      ).run();
    });

    const adminRow = db
      .prepare("SELECT id, username, full_name, role FROM admin_users WHERE role = 'super_admin' LIMIT 1")
      .get() as { id: number; username: string; full_name: string; role: AdminRole };

    const session = createAdminSession({
      id: adminRow.id,
      username: adminRow.username,
      fullName: adminRow.full_name,
      role: adminRow.role,
    });

    res.status(201).json({
      data: {
        token: session.token,
        user: session.user,
      },
    });
  });

  router.post('/admin/auth/login', rateLimitMiddleware('admin_auth', 15, 60_000), (req, res) => {
    const username = sanitizeText(req.body?.username, 40).toLowerCase();
    const password = String(req.body?.password ?? '');

    const userRow = db
      .prepare('SELECT id, username, full_name, role, password_hash, is_active FROM admin_users WHERE username = ?')
      .get(username) as
      | {
          id: number;
          username: string;
          full_name: string;
          role: AdminRole;
          password_hash: string | null;
          is_active: number;
        }
      | undefined;

    if (!userRow || userRow.is_active !== 1) {
      throw new DomainError(401, 'INVALID_CREDENTIALS', 'نام کاربری یا رمز عبور نادرست است.');
    }

    const envPass = getEnvPasscodeForRole(userRow.role);
    let authenticated = false;
    if (envPass) {
      authenticated = timingSafeStringEqual(envPass, password);
    } else if (userRow.password_hash) {
      authenticated = verifyPassword(password, userRow.password_hash);
    } else {
      throw new DomainError(409, 'SETUP_REQUIRED', 'ابتدا رمز عبور اولیه پنل مدیریت را تنظیم کنید.');
    }

    if (!authenticated) {
      throw new DomainError(401, 'INVALID_CREDENTIALS', 'نام کاربری یا رمز عبور نادرست است.');
    }

    db.prepare("UPDATE admin_users SET last_login_at = datetime('now') WHERE id = ?").run(userRow.id);

    const session = createAdminSession({
      id: userRow.id,
      username: userRow.username,
      fullName: userRow.full_name,
      role: userRow.role,
    });

    res.json({
      data: {
        token: session.token,
        user: session.user,
      },
    });
  });

  router.post('/admin/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token) revokeAdminSession(token);
    res.json({ data: { loggedOut: true } });
  });

  // =========================================================================
  // ADMIN PROTECTED ENDPOINTS (RBAC)
  // =========================================================================

  router.get('/admin/dashboard', requireAdmin('dashboard:read'), (_req, res) => {
    const stats = getAdminDashboardStats(db);
    res.json({ data: stats });
  });

  router.get('/admin/schedules', requireAdmin('schedules:read'), (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const data = getAdminSchedules(db, from, to);
    res.json({ data });
  });

  router.post('/admin/schedules', requireAdmin('schedules:write'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    saveWorkingHoursAndExceptions(db, {
      workingHours: Array.isArray(req.body?.workingHours) ? req.body.workingHours : undefined,
      exception: req.body?.exception ?? undefined,
      actor: { id: actor.id, role: actor.role, name: actor.fullName },
    });
    res.json({ data: getAdminSchedules(db) });
  });

  router.post('/admin/schedules/generate', requireAdmin('schedules:write'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const fromDate = String(req.body?.fromDate ?? '');
    const toDate = String(req.body?.toDate ?? '');
    const result = generateScheduleSlots(db, {
      fromDate,
      toDate,
      actor: { id: actor.id, role: actor.role, name: actor.fullName },
    });
    res.status(201).json({ data: result });
  });

  router.post('/admin/schedules/approve', requireAdmin('schedules:approve'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const slotIds = Array.isArray(req.body?.slotIds) ? req.body.slotIds.map(Number).filter(Boolean) : [];
    const result = approveScheduleSlots(db, {
      slotIds,
      actor: { id: actor.id, role: actor.role, name: actor.fullName },
    });
    res.json({ data: result });
  });

  router.post('/admin/schedules/publish', requireAdmin('schedules:publish'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const slotIds = Array.isArray(req.body?.slotIds) ? req.body.slotIds.map(Number).filter(Boolean) : [];
    const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
    const result = publishScheduleSlots(db, {
      slotIds,
      notes,
      actor: { id: actor.id, role: actor.role, name: actor.fullName },
    });
    res.json({ data: result });
  });

  router.post('/admin/schedules/slots/:id/block', requireAdmin('schedules:write'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    blockScheduleSlot(db, {
      slotId: Number(req.params.id),
      reason: String(req.body?.reason ?? ''),
      unblock: Boolean(req.body?.unblock),
      actor: { id: actor.id, role: actor.role, name: actor.fullName },
    });
    res.json({ data: { updated: true } });
  });

  router.patch('/admin/schedules/slots/:id', requireAdmin('schedules:write'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    editScheduleSlotTime(db, {
      slotId: Number(req.params.id),
      startTime: String(req.body?.startTime ?? ''),
      endTime: String(req.body?.endTime ?? ''),
      reason: String(req.body?.reason ?? ''),
      actor: { id: actor.id, role: actor.role, name: actor.fullName },
    });
    res.json({ data: { updated: true } });
  });

  router.get('/admin/appointments', requireAdmin('appointments:read'), (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    let sql = `
      SELECT
        a.id, a.tracking_code, a.service_id, a.slot_id, a.patient_id,
        a.status, a.payment_method, a.payment_status, a.channel,
        a.patient_notes, a.cancel_reason, a.created_at,
        d.full_name AS doctor_name, d.specialty AS doctor_specialty,
        d.clinic_name, d.clinic_address, d.clinic_phone, d.visit_instructions, d.cancellation_hours_limit,
        sv.title AS service_title, sv.fee_toman,
        sl.slot_date, sl.start_time, sl.end_time,
        p.full_name AS patient_name, p.mobile AS patient_mobile,
        pay.ref_id AS payment_ref,
        CASE WHEN bu.id IS NOT NULL AND bu.is_active = 1 THEN 1 ELSE 0 END AS bale_connected,
        COALESCE(pc.bale_messaging_consent, 0) AS bale_consent
      FROM appointments a
      JOIN doctors d ON d.id = a.doctor_id
      JOIN services sv ON sv.id = a.service_id
      JOIN appointment_slots sl ON sl.id = a.slot_id
      JOIN patients p ON p.id = a.patient_id
      LEFT JOIN payments pay ON pay.appointment_id = a.id
      LEFT JOIN bale_users bu ON bu.patient_id = p.id AND bu.is_active = 1
      LEFT JOIN patient_consents pc ON pc.patient_id = p.id
      WHERE 1=1
    `;
    const params: string[] = [];
    if (status && status !== 'all') {
      sql += ' AND a.status = ?';
      params.push(status);
    }
    if (q) {
      sql += ' AND (a.tracking_code LIKE ? OR p.full_name LIKE ? OR p.mobile LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY sl.slot_date DESC, sl.start_time DESC LIMIT 150';

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    const items = rows.map((r) => ({
      id: Number(r.id),
      trackingCode: String(r.tracking_code),
      doctorName: String(r.doctor_name),
      doctorSpecialty: String(r.doctor_specialty),
      clinicName: String(r.clinic_name),
      clinicAddress: String(r.clinic_address),
      clinicPhone: String(r.clinic_phone),
      visitInstructions: String(r.visit_instructions),
      serviceId: Number(r.service_id),
      serviceTitle: String(r.service_title),
      feeToman: Number(r.fee_toman),
      slotId: Number(r.slot_id),
      slotDate: String(r.slot_date),
      startTime: String(r.start_time),
      endTime: String(r.end_time),
      patientId: Number(r.patient_id),
      patientName: String(r.patient_name),
      patientMobile: String(r.patient_mobile),
      patientNotes: r.patient_notes ? String(r.patient_notes) : null,
      status: String(r.status),
      paymentMethod: String(r.payment_method),
      paymentStatus: String(r.payment_status),
      paymentRef: r.payment_ref ? String(r.payment_ref) : null,
      channel: String(r.channel),
      baleConnected: Number(r.bale_connected) === 1,
      baleConsentGranted: Number(r.bale_consent) === 1,
      cancelReason: r.cancel_reason ? String(r.cancel_reason) : null,
      createdAt: String(r.created_at),
      canCancel: String(r.status) === 'confirmed' || String(r.status) === 'pending_payment',
      canReschedule: false,
    }));

    res.json({ data: { appointments: items } });
  });

  router.patch('/admin/appointments/:code/status', requireAdmin('appointments:write'), async (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const nextStatus = String(req.body?.status ?? '');
    const reason = sanitizeText(req.body?.reason ?? '', 200);
    const code = String(req.params.code);

    if (nextStatus === 'cancelled') {
      const updated = cancelAppointment(db, {
        trackingCode: code,
        reason: reason || 'لغو توسط پنل مدیریت',
        byAdmin: { role: actor.role, name: actor.fullName },
      });
      processOutboxQueue(db).catch(() => {});
      res.json({ data: updated });
      return;
    }

    if (!['completed', 'no_show', 'confirmed'].includes(nextStatus)) {
      throw new DomainError(400, 'INVALID_STATUS', 'وضعیت انتخاب‌شده معتبر نیست.');
    }

    const appt = getAppointmentByCode(db, code);
    if (!appt) throw new DomainError(404, 'APPOINTMENT_NOT_FOUND', 'نوبت یافت نشد.');

    withTransaction(db, () => {
      db.prepare("UPDATE appointments SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
        nextStatus,
        appt.id
      );
      if (nextStatus === 'completed' && appt.paymentMethod === 'in_person') {
        db.prepare("UPDATE appointments SET payment_status = 'paid' WHERE id = ?").run(appt.id);
        db.prepare("UPDATE payments SET status = 'paid', verified_at = datetime('now') WHERE appointment_id = ?").run(
          appt.id
        );
      }
      db.prepare(
        `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
         VALUES (?, ?, ?, ?)`
      ).run(appt.id, `status_${nextStatus}`, actor.role, reason || `تغییر وضعیت به ${nextStatus}`);
      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES (?, ?, 'update_appointment_status', 'appointment', ?, ?)`
      ).run(actor.role, actor.fullName, code, `تغییر وضعیت به ${nextStatus}`);
    });

    res.json({ data: getAppointmentByCode(db, code) });
  });

  router.get('/admin/patients', requireAdmin('patients:read'), (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    let sql = `
      SELECT
        p.id, p.full_name, p.mobile, p.created_at,
        CASE WHEN bu.id IS NOT NULL AND bu.is_active = 1 THEN 1 ELSE 0 END AS bale_connected,
        bu.bale_chat_id,
        COALESCE(pc.bale_messaging_consent, 0) AS bale_consent,
        (SELECT COUNT(*) FROM appointments a WHERE a.patient_id = p.id AND a.status IN ('confirmed', 'pending_payment')) AS upcoming_count,
        (SELECT COUNT(*) FROM appointments a WHERE a.patient_id = p.id AND a.status NOT IN ('confirmed', 'pending_payment')) AS past_count
      FROM patients p
      LEFT JOIN bale_users bu ON bu.patient_id = p.id AND bu.is_active = 1
      LEFT JOIN patient_consents pc ON pc.patient_id = p.id
      WHERE 1=1
    `;
    const params: string[] = [];
    if (q) {
      sql += ' AND (p.full_name LIKE ? OR p.mobile LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like);
    }
    sql += ' ORDER BY p.id DESC LIMIT 120';

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json({
      data: {
        patients: rows.map((r) => ({
          id: Number(r.id),
          fullName: String(r.full_name),
          mobile: String(r.mobile),
          baleConnected: Number(r.bale_connected) === 1,
          baleConsentGranted: Number(r.bale_consent) === 1,
          baleChatMasked: maskIdentifier(r.bale_chat_id ? String(r.bale_chat_id) : null),
          upcomingCount: Number(r.upcoming_count),
          pastCount: Number(r.past_count),
          createdAt: String(r.created_at),
        })),
      },
    });
  });

  router.get('/admin/bale/dashboard', requireAdmin('bale:read'), (_req, res) => {
    const stats = getAdminDashboardStats(db);
    const sentCount = Number(
      (
        db
          .prepare("SELECT COUNT(*) AS cnt FROM notification_outbox WHERE status IN ('sent', 'sandbox_sent')")
          .get() as { cnt: number }
      ).cnt
    );
    const webhookCount = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM bale_webhook_events').get() as { cnt: number }).cnt
    );

    res.json({
      data: {
        botMode: process.env.BALE_BOT_TOKEN?.trim() ? 'live' : 'sandbox',
        botUsername: process.env.BALE_BOT_USERNAME?.trim() || 'dr_chaypaz_bot',
        webhookSecretConfigured: Boolean(process.env.BALE_WEBHOOK_SECRET?.trim()),
        connectedPatients: stats.baleConnectedPatients,
        unconnectedPatients: stats.baleUnconnectedPatients,
        sentMessages: sentCount,
        queuedMessages: stats.baleQueuedMessages,
        failedMessages: stats.baleFailedMessages,
        webhookEventsProcessed: webhookCount,
      },
    });
  });

  router.get('/admin/bale/messages', requireAdmin('bale:read'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT o.id, o.tracking_ref, p.full_name AS patient_name, o.message_type, o.payload_text,
                o.status, o.attempts, o.last_error, o.created_at, o.updated_at
         FROM notification_outbox o
         JOIN patients p ON p.id = o.patient_id
         ORDER BY o.id DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      data: {
        messages: rows.map((r) => ({
          id: Number(r.id),
          trackingRef: String(r.tracking_ref),
          patientName: String(r.patient_name),
          messageType: String(r.message_type),
          bodyPreview: String(r.payload_text),
          status: String(r.status),
          attempts: Number(r.attempts),
          lastError: r.last_error ? String(r.last_error) : null,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        })),
      },
    });
  });

  router.post('/admin/bale/messages/:id/retry', requireAdmin('bale:manage'), async (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const msgId = Number(req.params.id);
    await processOutboxQueue(db, msgId);
    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES (?, ?, 'retry_bale_message', 'outbox', ?, 'تلاش مجدد برای ارسال پیام بله')`
    ).run(actor.role, actor.fullName, String(msgId));
    res.json({ data: { retried: true } });
  });

  router.post('/admin/bale/unlink/:patientId', requireAdmin('bale:manage'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const result = unlinkBaleAccount(db, {
      patientId: Number(req.params.patientId),
      actor: { role: actor.role, name: actor.fullName },
    });
    res.json({ data: result });
  });

  router.get('/admin/settings', requireAdmin('settings:read'), (_req, res) => {
    res.json({ data: getDoctorProfile(db) });
  });

  router.patch('/admin/settings', requireAdmin('settings:write'), (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const body = req.body ?? {};
    withTransaction(db, () => {
      db.prepare(
        `UPDATE doctors
         SET full_name = ?,
             specialty = ?,
             medical_council_code = ?,
             is_sample_profile = ?,
             bio = ?,
             clinic_name = ?,
             clinic_address = ?,
             clinic_phone = ?,
             visit_instructions = ?,
             cancellation_hours_limit = ?,
             online_payment_enabled = ?,
             in_person_payment_enabled = ?,
             updated_at = datetime('now')
         WHERE id = (SELECT id FROM doctors LIMIT 1)`
      ).run(
        sanitizeText(body.fullName, 140),
        sanitizeText(body.specialty, 160),
        sanitizeText(body.medicalCouncilCode, 60),
        body.isSampleProfile ? 1 : 0,
        sanitizeText(body.bio, 1200),
        sanitizeText(body.clinicName, 140),
        sanitizeText(body.clinicAddress, 300),
        sanitizeText(body.clinicPhone, 40),
        sanitizeText(body.visitInstructions, 800),
        Math.max(0, Math.min(72, Number(body.cancellationHoursLimit) || 4)),
        body.onlinePaymentEnabled ? 1 : 0,
        body.inPersonPaymentEnabled ? 1 : 0
      );

      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES (?, ?, 'update_clinic_settings', 'doctor', '1', 'ویرایش مشخصات پزشک و تنظیمات مطب')`
      ).run(actor.role, actor.fullName);
    });
    res.json({ data: getDoctorProfile(db) });
  });

  router.get('/admin/consultations', requireAdmin('consultations:read'), (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const consultations = listAdminConsultations(db, { status, q });
    res.json({ data: { consultations } });
  });

  router.post('/admin/consultations/:code/reply', requireAdmin('consultations:reply'), async (req: AuthedRequest, res) => {
    const actor = req.adminSession!.user;
    const replyText = String(req.body?.replyText ?? '');
    const status = String(req.body?.status ?? 'answered') as
      | 'submitted'
      | 'under_review'
      | 'needs_info'
      | 'answered'
      | 'closed';
    const updated = replyToConsultation(db, {
      trackingCode: req.params.code,
      replyText,
      status,
      actor: { id: actor.id, role: actor.role, name: actor.fullName },
    });
    processOutboxQueue(db).catch(() => {});
    res.json({ data: updated });
  });

  router.get('/admin/audit-logs', requireAdmin('audit:read'), (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100')
      .all() as Array<Record<string, unknown>>;
    res.json({
      data: {
        logs: rows.map((r) => ({
          id: Number(r.id),
          actorRole: String(r.actor_role),
          actorName: String(r.actor_name),
          action: String(r.action),
          targetType: String(r.target_type),
          targetId: String(r.target_id),
          details: String(r.details),
          createdAt: String(r.created_at),
        })),
      },
    });
  });

  router.get('/openapi', (_req, res) => {
    const specPath = path.resolve(process.cwd(), 'docs/openapi.yaml');
    if (fs.existsSync(specPath)) {
      res.type('text/yaml; charset=utf-8').send(fs.readFileSync(specPath, 'utf8'));
      return;
    }
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'OpenAPI spec not found' } });
  });

  // Centralized error handler — never leaks internal stack traces
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(err.status).json({
        error: { code: err.code, message: err.message },
      });
      return;
    }
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'خطایی در پردازش درخواست رخ داد. لطفاً لحظاتی بعد دوباره تلاش کنید.',
      },
    });
  });

  return router;
}
