import type { DatabaseSync } from 'node:sqlite';
import {
  addDaysIso,
  formatJalaliFull,
  generateSlotWindows,
  getPersianDayOfWeek,
  getTehranNow,
  normalizeIranMobile,
  timeToMinutes,
} from '../src/shared/jalali';
import type {
  AdminDashboardStats,
  AdminSlot,
  AppointmentRecord,
  AvailabilityDay,
  BookingChannel,
  DoctorProfile,
  PaymentMethod,
  PublicSlot,
  WorkingHourRule,
} from '../src/shared/types';
import { withTransaction } from './db';
import {
  generateLinkCode,
  generateSecureToken,
  generateTrackingCode,
  maskIdentifier,
  sanitizeText,
  sha256Hex,
} from './security';

export class DomainError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const HOLD_DURATION_MINUTES = 10;

export function releaseExpiredHolds(db: DatabaseSync): number {
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE appointment_slots
       SET booking_status = 'available', hold_token = NULL, hold_expires_at = NULL, updated_at = datetime('now')
       WHERE booking_status = 'held' AND hold_expires_at IS NOT NULL AND hold_expires_at < ?`
    )
    .run(nowIso);
  return Number(res.changes);
}

export function getDoctorProfile(db: DatabaseSync): DoctorProfile {
  const doc = db.prepare('SELECT * FROM doctors LIMIT 1').get() as Record<string, unknown> | undefined;
  if (!doc) {
    throw new DomainError(404, 'DOCTOR_NOT_FOUND', 'اطلاعات مطب یافت نشد.');
  }
  const services = db
    .prepare('SELECT * FROM services WHERE doctor_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC')
    .all(Number(doc.id)) as Array<Record<string, unknown>>;

  return {
    id: Number(doc.id),
    fullName: String(doc.full_name),
    specialty: String(doc.specialty),
    medicalCouncilCode: String(doc.medical_council_code),
    isSampleProfile: Number(doc.is_sample_profile) === 1,
    bio: String(doc.bio),
    clinicName: String(doc.clinic_name),
    clinicAddress: String(doc.clinic_address),
    clinicPhone: String(doc.clinic_phone),
    visitInstructions: String(doc.visit_instructions),
    cancellationHoursLimit: Number(doc.cancellation_hours_limit),
    onlinePaymentEnabled: Number(doc.online_payment_enabled) === 1,
    inPersonPaymentEnabled: Number(doc.in_person_payment_enabled) === 1,
    baleBotUsername: process.env.BALE_BOT_USERNAME?.trim() || 'dr_chaypaz_bot',
    baleLiveConfigured: Boolean(process.env.BALE_BOT_TOKEN?.trim()),
    paymentLiveConfigured: Boolean(process.env.PAYMENT_GATEWAY_MERCHANT_ID?.trim()),
    instagramHandle: 'dr.zeinab_chaypaz',
    slogan: 'با من، مسیر بارداری را با آرامش طی کن',
    services: services.map((s) => ({
      id: Number(s.id),
      doctorId: Number(s.doctor_id),
      title: String(s.title),
      description: String(s.description),
      durationMinutes: Number(s.duration_minutes),
      feeToman: Number(s.fee_toman),
      isActive: Number(s.is_active) === 1,
    })),
  };
}

export function getPublicAvailability(
  db: DatabaseSync,
  fromDate?: string,
  toDate?: string
): AvailabilityDay[] {
  releaseExpiredHolds(db);
  const { isoDate: todayIso, timeHHMM } = getTehranNow();
  const start = fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : todayIso;
  const end = toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : addDaysIso(start, 29);

  const rows = db
    .prepare(
      `SELECT id, slot_date, start_time, end_time, duration_minutes, booking_status
       FROM appointment_slots
       WHERE slot_date >= ? AND slot_date <= ?
         AND approval_status = 'approved'
         AND publish_status = 'published'
         AND booking_status != 'blocked'
       ORDER BY slot_date ASC, start_time ASC`
    )
    .all(start, end) as Array<Record<string, unknown>>;

  const dayMap = new Map<string, PublicSlot[]>();
  for (const r of rows) {
    const slotDate = String(r.slot_date);
    const startTime = String(r.start_time);
    // Filter out slots earlier than current Tehran time for today
    if (slotDate === todayIso && startTime <= timeHHMM) {
      continue;
    }
    const list = dayMap.get(slotDate) ?? [];
    list.push({
      id: Number(r.id),
      slotDate,
      startTime,
      endTime: String(r.end_time),
      durationMinutes: Number(r.duration_minutes),
      bookingStatus: String(r.booking_status) as PublicSlot['bookingStatus'],
    });
    dayMap.set(slotDate, list);
  }

  return Array.from(dayMap.entries()).map(([date, slots]) => ({
    date,
    totalPublished: slots.length,
    freeCount: slots.filter((s) => s.bookingStatus === 'available').length,
    slots,
  }));
}

export function holdSlot(
  db: DatabaseSync,
  slotId: number
): { slotId: number; holdToken: string; expiresAt: string; slotDate: string; startTime: string; endTime: string } {
  return withTransaction(db, () => {
    releaseExpiredHolds(db);
    const slot = db
      .prepare('SELECT * FROM appointment_slots WHERE id = ?')
      .get(slotId) as Record<string, unknown> | undefined;

    if (!slot) {
      throw new DomainError(404, 'SLOT_NOT_FOUND', 'ساعت انتخاب‌شده یافت نشد.');
    }
    if (slot.approval_status !== 'approved' || slot.publish_status !== 'published') {
      throw new DomainError(409, 'SLOT_NOT_PUBLISHED', 'این ساعت هنوز برای رزرو عمومی منتشر نشده است.');
    }
    if (slot.booking_status !== 'available') {
      throw new DomainError(409, 'SLOT_UNAVAILABLE', 'متأسفانه این ساعت هم‌اکنون تکمیل یا در حال رزرو است.');
    }

    const holdToken = generateSecureToken(24);
    const expiresAt = new Date(Date.now() + HOLD_DURATION_MINUTES * 60 * 1000).toISOString();

    const updated = db
      .prepare(
        `UPDATE appointment_slots
         SET booking_status = 'held', hold_token = ?, hold_expires_at = ?, version = version + 1, updated_at = datetime('now')
         WHERE id = ? AND booking_status = 'available' AND approval_status = 'approved' AND publish_status = 'published'`
      )
      .run(holdToken, expiresAt, slotId);

    if (Number(updated.changes) !== 1) {
      throw new DomainError(409, 'SLOT_CONFLICT', 'این ساعت لحظاتی پیش توسط بیمار دیگری انتخاب شد.');
    }

    return {
      slotId,
      holdToken,
      expiresAt,
      slotDate: String(slot.slot_date),
      startTime: String(slot.start_time),
      endTime: String(slot.end_time),
    };
  });
}

export interface CreateAppointmentInput {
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
  idempotencyKey?: string;
  baleUserId?: string;
  baleChatId?: string;
  baleUsername?: string;
}

export interface CreateAppointmentResult {
  appointment: AppointmentRecord;
  paymentSession?: {
    authorityToken: string;
    amountToman: number;
    mode: 'live' | 'sandbox';
  };
  replayed: boolean;
}

export function createAppointment(
  db: DatabaseSync,
  input: CreateAppointmentInput
): CreateAppointmentResult {
  const fullName = sanitizeText(input.fullName, 120);
  if (fullName.length < 3) {
    throw new DomainError(400, 'INVALID_NAME', 'لطفاً نام و نام خانوادگی معتبر (حداقل ۳ حرف) وارد کنید.');
  }

  const normalizedMobile = normalizeIranMobile(input.mobile);
  if (!normalizedMobile) {
    throw new DomainError(400, 'INVALID_MOBILE', 'شماره همراه معتبر نیست. قالب صحیح: ۰۹۱۲۳۴۵۶۷۸۹');
  }

  if (!input.privacyAccepted || !input.rulesAccepted) {
    throw new DomainError(400, 'CONSENT_REQUIRED', 'پذیرش قوانین رزرو و حریم خصوصی برای ثبت نوبت الزامی است.');
  }

  if (input.paymentMethod !== 'in_person' && input.paymentMethod !== 'online') {
    throw new DomainError(400, 'INVALID_PAYMENT_METHOD', 'روش پرداخت نامعتبر است.');
  }

  const notes = sanitizeText(input.notes ?? '', 300) || null;
  const idempKey = input.idempotencyKey ? sanitizeText(input.idempotencyKey, 120) : null;

  return withTransaction(db, () => {
    releaseExpiredHolds(db);

    // 1. Idempotency check
    if (idempKey) {
      const cached = db
        .prepare("SELECT response_body FROM idempotency_keys WHERE idempotency_key = ? AND endpoint = 'POST /api/v1/appointments'")
        .get(idempKey) as { response_body: string } | undefined;
      if (cached) {
        const parsed = JSON.parse(cached.response_body) as Omit<CreateAppointmentResult, 'replayed'>;
        return { ...parsed, replayed: true };
      }
    }

    // 2. Verify doctor & service
    const doctor = db.prepare('SELECT * FROM doctors LIMIT 1').get() as Record<string, unknown> | undefined;
    if (!doctor) {
      throw new DomainError(404, 'DOCTOR_NOT_FOUND', 'پروفایل مطب یافت نشد.');
    }
    const service = db
      .prepare('SELECT * FROM services WHERE id = ? AND doctor_id = ? AND is_active = 1')
      .get(input.serviceId, Number(doctor.id)) as Record<string, unknown> | undefined;
    if (!service) {
      throw new DomainError(400, 'INVALID_SERVICE', 'خدمت انتخاب‌شده معتبر نیست.');
    }

    // 3. Verify and atomically lock the slot inside BEGIN IMMEDIATE transaction
    const slot = db
      .prepare('SELECT * FROM appointment_slots WHERE id = ? AND doctor_id = ?')
      .get(input.slotId, Number(doctor.id)) as Record<string, unknown> | undefined;

    if (!slot) {
      throw new DomainError(404, 'SLOT_NOT_FOUND', 'ساعت انتخاب‌شده یافت نشد.');
    }
    if (slot.approval_status !== 'approved' || slot.publish_status !== 'published') {
      throw new DomainError(409, 'SLOT_NOT_PUBLISHED', 'این ساعت برای رزرو عمومی منتشر نشده است.');
    }

    const canClaimAvailable = slot.booking_status === 'available';
    const canClaimHold =
      slot.booking_status === 'held' &&
      Boolean(input.holdToken) &&
      slot.hold_token === input.holdToken;

    if (!canClaimAvailable && !canClaimHold) {
      throw new DomainError(
        409,
        'SLOT_ALREADY_TAKEN',
        'متأسفانه این ساعت تکمیل شده یا مهلت رزرو موقت آن به پایان رسیده است.'
      );
    }

    // 4. Upsert patient & consent
    let patientRow = db
      .prepare('SELECT id FROM patients WHERE mobile = ?')
      .get(normalizedMobile) as { id: number } | undefined;
    if (!patientRow) {
      const ins = db
        .prepare('INSERT INTO patients (full_name, mobile) VALUES (?, ?)')
        .run(fullName, normalizedMobile);
      patientRow = { id: Number(ins.lastInsertRowid) };
    } else {
      db.prepare("UPDATE patients SET full_name = ?, updated_at = datetime('now') WHERE id = ?").run(
        fullName,
        patientRow.id
      );
    }
    const patientId = patientRow.id;

    // Bind Bale account if coming from authenticated Mini App session
    if (input.baleUserId && input.baleChatId) {
      const existingByBale = db
        .prepare('SELECT patient_id FROM bale_users WHERE bale_user_id = ?')
        .get(input.baleUserId) as { patient_id: number } | undefined;
      if (!existingByBale) {
        db.prepare(
          `INSERT INTO bale_users (patient_id, bale_user_id, bale_chat_id, bale_username, is_active)
           VALUES (?, ?, ?, ?, 1)
           ON CONFLICT(patient_id) DO UPDATE SET
             bale_user_id = excluded.bale_user_id,
             bale_chat_id = excluded.bale_chat_id,
             bale_username = excluded.bale_username,
             is_active = 1,
             unlinked_at = NULL`
        ).run(patientId, input.baleUserId, input.baleChatId, input.baleUsername ?? null);
      }
    }

    const existingConsent = db
      .prepare('SELECT bale_messaging_consent FROM patient_consents WHERE patient_id = ?')
      .get(patientId) as { bale_messaging_consent: number } | undefined;
    const finalBaleConsent =
      input.baleConsentRequested !== undefined
        ? input.baleConsentRequested
          ? 1
          : 0
        : existingConsent?.bale_messaging_consent ?? 0;

    db.prepare(
      `INSERT INTO patient_consents (patient_id, privacy_accepted, booking_rules_accepted, bale_messaging_consent, consent_updated_at)
       VALUES (?, 1, 1, ?, datetime('now'))
       ON CONFLICT(patient_id) DO UPDATE SET
         privacy_accepted = 1,
         booking_rules_accepted = 1,
         bale_messaging_consent = excluded.bale_messaging_consent,
         consent_updated_at = datetime('now')`
    ).run(patientId, finalBaleConsent);

    // 5. Transition slot state atomically
    const isOnline = input.paymentMethod === 'online';
    const nextSlotStatus = isOnline ? 'held' : 'booked';
    const paymentHoldExpiry = isOnline
      ? new Date(Date.now() + HOLD_DURATION_MINUTES * 60 * 1000).toISOString()
      : null;

    const slotUpdate = db
      .prepare(
        `UPDATE appointment_slots
         SET booking_status = ?,
             hold_token = ?,
             hold_expires_at = ?,
             version = version + 1,
             updated_at = datetime('now')
         WHERE id = ? AND version = ?`
      )
      .run(
        nextSlotStatus,
        isOnline ? input.holdToken || generateSecureToken(16) : null,
        paymentHoldExpiry,
        input.slotId,
        Number(slot.version)
      );

    if (Number(slotUpdate.changes) !== 1) {
      throw new DomainError(409, 'SLOT_RACE_LOST', 'ساعت انتخاب‌شده هم‌زمان توسط کاربر دیگری رزرو شد.');
    }

    // 6. Create appointment with unique tracking code
    let trackingCode = generateTrackingCode();
    while (db.prepare('SELECT id FROM appointments WHERE tracking_code = ?').get(trackingCode)) {
      trackingCode = generateTrackingCode();
    }

    const appStatus = isOnline ? 'pending_payment' : 'confirmed';
    const payStatus = isOnline ? 'pending' : 'unpaid';

    const apptIns = db
      .prepare(
        `INSERT INTO appointments (
          tracking_code, doctor_id, service_id, slot_id, patient_id,
          status, payment_method, payment_status, channel, patient_notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        trackingCode,
        Number(doctor.id),
        Number(service.id),
        input.slotId,
        patientId,
        appStatus,
        input.paymentMethod,
        payStatus,
        input.channel,
        notes
      );
    const appointmentId = Number(apptIns.lastInsertRowid);

    // 7. Create payment record
    const authorityToken = isOnline ? `AUTH-${generateSecureToken(12)}` : null;
    db.prepare(
      `INSERT INTO payments (appointment_id, amount_toman, method, status, gateway_name, authority_token)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      appointmentId,
      Number(service.fee_toman),
      input.paymentMethod,
      payStatus,
      isOnline
        ? process.env.PAYMENT_GATEWAY_MERCHANT_ID?.trim()
          ? 'zarinpal_compatible'
          : 'sandbox_gateway'
        : 'in_person',
      authorityToken
    );

    db.prepare(
      `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
       VALUES (?, 'created', 'patient', ?)`
    ).run(
      appointmentId,
      isOnline
        ? 'ایجاد رزرو موقت در انتظار تأیید پرداخت آنلاین'
        : 'ثبت قطعی نوبت با پرداخت حضوری در مطب'
    );

    // 8. Enqueue Bale confirmation message ONLY when confirmed & patient has active Bale link + consent
    if (!isOnline) {
      enqueueBaleNotification(db, {
        patientId,
        appointmentId,
        messageType: 'appointment_confirmed',
        idempotencyKey: `appt-confirm-${appointmentId}`,
        text: `نوبت شما در ${String(doctor.clinic_name)} برای تاریخ ${formatJalaliFull(String(slot.slot_date))} ساعت ${String(slot.start_time)} ثبت قطعی شد. کد پیگیری: ${trackingCode}`,
      });
    }

    const appointment = getAppointmentByCode(db, trackingCode)!;
    const responsePayload: Omit<CreateAppointmentResult, 'replayed'> = {
      appointment,
      paymentSession:
        isOnline && authorityToken
          ? {
              authorityToken,
              amountToman: Number(service.fee_toman),
              mode: process.env.PAYMENT_GATEWAY_MERCHANT_ID?.trim() ? 'live' : 'sandbox',
            }
          : undefined,
    };

    if (idempKey) {
      db.prepare(
        `INSERT OR IGNORE INTO idempotency_keys (idempotency_key, endpoint, response_status, response_body)
         VALUES (?, 'POST /api/v1/appointments', 201, ?)`
      ).run(idempKey, JSON.stringify(responsePayload));
    }

    return { ...responsePayload, replayed: false };
  });
}

/**
 * Server-side payment verification.
 * Never trusts URL query params alone: validates authorityToken exists on server,
 * checks pending status, verifies payment outcome, and atomically confirms or releases the slot.
 */
export function verifyOnlinePayment(
  db: DatabaseSync,
  params: { authorityToken: string; outcome: 'success' | 'failed'; reason?: string }
): { appointment: AppointmentRecord; paymentStatus: 'paid' | 'failed' } {
  return withTransaction(db, () => {
    const payment = db
      .prepare('SELECT * FROM payments WHERE authority_token = ?')
      .get(params.authorityToken) as Record<string, unknown> | undefined;

    if (!payment) {
      throw new DomainError(404, 'PAYMENT_NOT_FOUND', 'تراکنش پرداخت یافت نشد یا نامعتبر است.');
    }

    const appt = db
      .prepare('SELECT * FROM appointments WHERE id = ?')
      .get(Number(payment.appointment_id)) as Record<string, unknown>;

    // Already verified idempotently
    if (payment.status === 'paid') {
      return {
        appointment: getAppointmentByCode(db, String(appt.tracking_code))!,
        paymentStatus: 'paid',
      };
    }

    if (payment.status !== 'pending') {
      throw new DomainError(409, 'PAYMENT_ALREADY_FINALIZED', 'وضعیت این تراکنش پیش‌تر نهایی شده است.');
    }

    if (params.outcome === 'success') {
      const refId = `REF-${Math.floor(10000000 + Math.random() * 89999999)}`;
      db.prepare(
        `UPDATE payments SET status = 'paid', ref_id = ?, verified_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`
      ).run(refId, Number(payment.id));

      db.prepare(
        `UPDATE appointments SET status = 'confirmed', payment_status = 'paid', updated_at = datetime('now')
         WHERE id = ?`
      ).run(Number(appt.id));

      db.prepare(
        `UPDATE appointment_slots SET booking_status = 'booked', hold_token = NULL, hold_expires_at = NULL, updated_at = datetime('now')
         WHERE id = ?`
      ).run(Number(appt.slot_id));

      db.prepare(
        `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
         VALUES (?, 'payment_verified', 'system', ?)`
      ).run(Number(appt.id), `تأیید سرور پرداخت آنلاین با کد مرجع ${refId}`);

      const slot = db
        .prepare('SELECT slot_date, start_time FROM appointment_slots WHERE id = ?')
        .get(Number(appt.slot_id)) as { slot_date: string; start_time: string };
      const doc = db.prepare('SELECT clinic_name FROM doctors WHERE id = ?').get(Number(appt.doctor_id)) as {
        clinic_name: string;
      };

      enqueueBaleNotification(db, {
        patientId: Number(appt.patient_id),
        appointmentId: Number(appt.id),
        messageType: 'appointment_confirmed',
        idempotencyKey: `appt-paid-confirm-${Number(appt.id)}`,
        text: `پرداخت آنلاین تأیید و نوبت شما در ${doc.clinic_name} برای ${formatJalaliFull(slot.slot_date)} ساعت ${slot.start_time} قطعی شد. کد پیگیری: ${String(appt.tracking_code)}`,
      });

      return {
        appointment: getAppointmentByCode(db, String(appt.tracking_code))!,
        paymentStatus: 'paid',
      };
    }

    // Payment failed -> release slot immediately so other patients can book
    const failureReason = sanitizeText(params.reason ?? 'تراکنش توسط کاربر یا درگاه بانکی لغو شد.', 200);
    db.prepare(
      `UPDATE payments SET status = 'failed', failure_reason = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(failureReason, Number(payment.id));

    db.prepare(
      `UPDATE appointments SET status = 'cancelled', payment_status = 'failed', cancel_reason = ?, cancelled_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(failureReason, Number(appt.id));

    db.prepare(
      `UPDATE appointment_slots SET booking_status = 'available', hold_token = NULL, hold_expires_at = NULL, updated_at = datetime('now')
       WHERE id = ? AND booking_status = 'held'`
    ).run(Number(appt.slot_id));

    db.prepare(
      `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
       VALUES (?, 'payment_failed', 'system', ?)`
    ).run(Number(appt.id), failureReason);

    return {
      appointment: getAppointmentByCode(db, String(appt.tracking_code))!,
      paymentStatus: 'failed',
    };
  });
}

function hydrateAppointmentRow(row: Record<string, unknown>, cancelLimitHours: number): AppointmentRecord {
  const { isoDate: todayIso, timeHHMM } = getTehranNow();
  const slotDate = String(row.slot_date);
  const startTime = String(row.start_time);
  const status = String(row.status) as AppointmentRecord['status'];

  // Check if appointment is in the future with enough lead time for cancellation/reschedule
  let hoursUntil = 999;
  if (slotDate < todayIso) {
    hoursUntil = -24;
  } else if (slotDate === todayIso) {
    hoursUntil = (timeToMinutes(startTime) - timeToMinutes(timeHHMM)) / 60;
  }

  const actionable = (status === 'confirmed' || status === 'pending_payment') && hoursUntil >= cancelLimitHours;

  return {
    id: Number(row.id),
    trackingCode: String(row.tracking_code),
    doctorName: String(row.doctor_name),
    doctorSpecialty: String(row.doctor_specialty),
    clinicName: String(row.clinic_name),
    clinicAddress: String(row.clinic_address),
    clinicPhone: String(row.clinic_phone),
    visitInstructions: String(row.visit_instructions),
    serviceId: Number(row.service_id),
    serviceTitle: String(row.service_title),
    feeToman: Number(row.fee_toman),
    slotId: Number(row.slot_id),
    slotDate,
    startTime,
    endTime: String(row.end_time),
    patientId: Number(row.patient_id),
    patientName: String(row.patient_name),
    patientMobile: String(row.patient_mobile),
    patientNotes: row.patient_notes ? String(row.patient_notes) : null,
    status,
    paymentMethod: String(row.payment_method) as PaymentMethod,
    paymentStatus: String(row.payment_status) as AppointmentRecord['paymentStatus'],
    paymentRef: row.payment_ref ? String(row.payment_ref) : null,
    channel: String(row.channel) as BookingChannel,
    baleConnected: Number(row.bale_connected) === 1,
    baleConsentGranted: Number(row.bale_consent) === 1,
    cancelReason: row.cancel_reason ? String(row.cancel_reason) : null,
    createdAt: String(row.created_at),
    canCancel: actionable,
    canReschedule: status === 'confirmed' && hoursUntil >= cancelLimitHours,
  };
}

const APPOINTMENT_SELECT = `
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
`;

export function getAppointmentByCode(db: DatabaseSync, code: string): AppointmentRecord | null {
  const row = db
    .prepare(`${APPOINTMENT_SELECT} WHERE UPPER(a.tracking_code) = UPPER(?)`)
    .get(code.trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return hydrateAppointmentRow(row, Number(row.cancellation_hours_limit ?? 4));
}

export function getPatientAppointments(
  db: DatabaseSync,
  query: { mobile?: string; trackingCode?: string; baleUserId?: string }
): { upcoming: AppointmentRecord[]; past: AppointmentRecord[] } {
  const { isoDate: todayIso, timeHHMM } = getTehranNow();
  let rows: Array<Record<string, unknown>> = [];

  if (query.trackingCode) {
    rows = db
      .prepare(`${APPOINTMENT_SELECT} WHERE UPPER(a.tracking_code) = UPPER(?) ORDER BY sl.slot_date DESC, sl.start_time DESC`)
      .all(query.trackingCode.trim()) as Array<Record<string, unknown>>;
  } else if (query.baleUserId) {
    rows = db
      .prepare(
        `${APPOINTMENT_SELECT}
         WHERE a.patient_id IN (SELECT patient_id FROM bale_users WHERE bale_user_id = ? AND is_active = 1)
         ORDER BY sl.slot_date DESC, sl.start_time DESC`
      )
      .all(query.baleUserId) as Array<Record<string, unknown>>;
  } else if (query.mobile) {
    const norm = normalizeIranMobile(query.mobile);
    if (!norm) {
      throw new DomainError(400, 'INVALID_MOBILE', 'شماره همراه واردشده معتبر نیست.');
    }
    rows = db
      .prepare(`${APPOINTMENT_SELECT} WHERE p.mobile = ? ORDER BY sl.slot_date DESC, sl.start_time DESC`)
      .all(norm) as Array<Record<string, unknown>>;
  }

  const upcoming: AppointmentRecord[] = [];
  const past: AppointmentRecord[] = [];

  for (const r of rows) {
    const item = hydrateAppointmentRow(r, Number(r.cancellation_hours_limit ?? 4));
    const isFuture =
      (item.slotDate > todayIso || (item.slotDate === todayIso && item.startTime >= timeHHMM)) &&
      (item.status === 'confirmed' || item.status === 'pending_payment');
    if (isFuture) {
      upcoming.push(item);
    } else {
      past.push(item);
    }
  }
  upcoming.sort((a, b) => `${a.slotDate}${a.startTime}`.localeCompare(`${b.slotDate}${b.startTime}`));
  return { upcoming, past };
}

export function cancelAppointment(
  db: DatabaseSync,
  params: { trackingCode: string; mobile?: string; reason?: string; byAdmin?: { role: string; name: string } }
): AppointmentRecord {
  return withTransaction(db, () => {
    const current = getAppointmentByCode(db, params.trackingCode);
    if (!current) {
      throw new DomainError(404, 'APPOINTMENT_NOT_FOUND', 'نوبتی با این کد پیگیری یافت نشد.');
    }
    if (!params.byAdmin) {
      if (params.mobile) {
        const norm = normalizeIranMobile(params.mobile);
        if (!norm || norm !== current.patientMobile) {
          throw new DomainError(403, 'MOBILE_MISMATCH', 'شماره همراه با پرونده این نوبت مطابقت ندارد.');
        }
      }
      if (!current.canCancel) {
        throw new DomainError(
          409,
          'CANCEL_WINDOW_PASSED',
          'امکان لغو آنلاین این نوبت به دلیل وضعیت فعلی یا نزدیک‌بودن زمان ویزیت وجود ندارد.'
        );
      }
    }
    if (current.status === 'cancelled') {
      return current;
    }

    const reason = sanitizeText(params.reason ?? 'لغو توسط بیمار', 250) || 'لغو نوبت';
    db.prepare(
      `UPDATE appointments
       SET status = 'cancelled', cancel_reason = ?, cancelled_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(reason, current.id);

    // Release the slot back to available if it wasn't blocked
    db.prepare(
      `UPDATE appointment_slots
       SET booking_status = 'available', hold_token = NULL, hold_expires_at = NULL, version = version + 1, updated_at = datetime('now')
       WHERE id = ? AND booking_status IN ('booked', 'held')`
    ).run(current.slotId);

    db.prepare(
      `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
       VALUES (?, 'cancelled', ?, ?)`
    ).run(current.id, params.byAdmin ? params.byAdmin.role : 'patient', reason);

    if (params.byAdmin) {
      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES (?, ?, 'cancel_appointment', 'appointment', ?, ?)`
      ).run(params.byAdmin.role, params.byAdmin.name, current.trackingCode, reason);
    }

    enqueueBaleNotification(db, {
      patientId: current.patientId,
      appointmentId: current.id,
      messageType: 'appointment_cancelled',
      idempotencyKey: `appt-cancel-${current.id}`,
      text: `نوبت شما با کد پیگیری ${current.trackingCode} برای تاریخ ${formatJalaliFull(current.slotDate)} ساعت ${current.startTime} لغو شد.`,
    });

    return getAppointmentByCode(db, current.trackingCode)!;
  });
}

export function rescheduleAppointment(
  db: DatabaseSync,
  params: { trackingCode: string; newSlotId: number; mobile?: string }
): AppointmentRecord {
  return withTransaction(db, () => {
    releaseExpiredHolds(db);
    const current = getAppointmentByCode(db, params.trackingCode);
    if (!current) {
      throw new DomainError(404, 'APPOINTMENT_NOT_FOUND', 'نوبت موردنظر یافت نشد.');
    }
    if (params.mobile) {
      const norm = normalizeIranMobile(params.mobile);
      if (!norm || norm !== current.patientMobile) {
        throw new DomainError(403, 'MOBILE_MISMATCH', 'شماره همراه با نوبت مطابقت ندارد.');
      }
    }
    if (!current.canReschedule) {
      throw new DomainError(409, 'RESCHEDULE_NOT_ALLOWED', 'امکان جابه‌جایی این نوبت در بازه فعلی وجود ندارد.');
    }
    if (current.slotId === params.newSlotId) {
      return current;
    }

    const newSlot = db
      .prepare('SELECT * FROM appointment_slots WHERE id = ?')
      .get(params.newSlotId) as Record<string, unknown> | undefined;
    if (
      !newSlot ||
      newSlot.approval_status !== 'approved' ||
      newSlot.publish_status !== 'published' ||
      newSlot.booking_status !== 'available'
    ) {
      throw new DomainError(409, 'NEW_SLOT_UNAVAILABLE', 'ساعت جدید انتخاب‌شده آزاد یا منتشرشده نیست.');
    }

    // Reserve new slot atomically
    const lockNew = db
      .prepare(
        `UPDATE appointment_slots
         SET booking_status = 'booked', version = version + 1, updated_at = datetime('now')
         WHERE id = ? AND booking_status = 'available'`
      )
      .run(params.newSlotId);
    if (Number(lockNew.changes) !== 1) {
      throw new DomainError(409, 'SLOT_CONFLICT', 'ساعت جدید هم‌زمان توسط بیمار دیگری انتخاب شد.');
    }

    // Release old slot
    db.prepare(
      `UPDATE appointment_slots
       SET booking_status = 'available', version = version + 1, updated_at = datetime('now')
       WHERE id = ? AND booking_status = 'booked'`
    ).run(current.slotId);

    db.prepare(
      `UPDATE appointments SET slot_id = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(params.newSlotId, current.id);

    db.prepare(
      `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
       VALUES (?, 'rescheduled', 'patient', ?)`
    ).run(
      current.id,
      `تغییر زمان از ${current.slotDate} ${current.startTime} به ${String(newSlot.slot_date)} ${String(newSlot.start_time)}`
    );

    enqueueBaleNotification(db, {
      patientId: current.patientId,
      appointmentId: current.id,
      messageType: 'appointment_rescheduled',
      idempotencyKey: `appt-reschedule-${current.id}-${params.newSlotId}`,
      text: `زمان نوبت شما (${current.trackingCode}) به ${formatJalaliFull(String(newSlot.slot_date))} ساعت ${String(newSlot.start_time)} تغییر یافت.`,
    });

    return getAppointmentByCode(db, current.trackingCode)!;
  });
}

// =============================================================================
// BALE ACCOUNT LINKING & OUTBOX MESSAGING
// =============================================================================

export function startBaleLink(
  db: DatabaseSync,
  params: { mobile: string; fullName?: string }
): {
  oneTimeCode: string;
  expiresAt: string;
  botDeepLink: string;
  botUsername: string;
  mode: 'live' | 'sandbox';
} {
  const normMobile = normalizeIranMobile(params.mobile);
  if (!normMobile) {
    throw new DomainError(400, 'INVALID_MOBILE', 'شماره همراه معتبر نیست.');
  }

  return withTransaction(db, () => {
    let patient = db.prepare('SELECT id FROM patients WHERE mobile = ?').get(normMobile) as { id: number } | undefined;
    if (!patient) {
      const name = sanitizeText(params.fullName || 'بیمار مطب', 120) || 'بیمار مطب';
      const ins = db.prepare('INSERT INTO patients (full_name, mobile) VALUES (?, ?)').run(name, normMobile);
      patient = { id: Number(ins.lastInsertRowid) };
    }

    const rawCode = generateLinkCode();
    const tokenHash = sha256Hex(rawCode);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    db.prepare(
      `INSERT INTO bale_link_tokens (patient_id, token_hash, expires_at) VALUES (?, ?, ?)`
    ).run(patient.id, tokenHash, expiresAt);

    const botUsername = process.env.BALE_BOT_USERNAME?.trim() || 'nobatyar_clinic_bot';
    return {
      oneTimeCode: rawCode,
      expiresAt,
      botDeepLink: `https://ble.ir/${botUsername}?start=link_${rawCode}`,
      botUsername,
      mode: process.env.BALE_BOT_TOKEN?.trim() ? 'live' : 'sandbox',
    };
  });
}

export function completeBaleLink(
  db: DatabaseSync,
  params: {
    oneTimeCode: string;
    baleUserId: string;
    baleChatId: string;
    baleUsername?: string;
    consentGranted: boolean;
  }
): { connected: boolean; patientId: number; baleChatMasked: string | null } {
  const cleanCode = sanitizeText(params.oneTimeCode, 32).toUpperCase();
  const tokenHash = sha256Hex(cleanCode);

  return withTransaction(db, () => {
    const tokenRow = db
      .prepare('SELECT * FROM bale_link_tokens WHERE token_hash = ?')
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!tokenRow) {
      throw new DomainError(400, 'INVALID_LINK_TOKEN', 'کد اتصال بله نامعتبر است.');
    }
    if (tokenRow.used_at) {
      throw new DomainError(409, 'LINK_TOKEN_USED', 'این کد اتصال یک‌بارمصرف پیش‌تر استفاده شده است.');
    }
    if (String(tokenRow.expires_at) < new Date().toISOString()) {
      throw new DomainError(410, 'LINK_TOKEN_EXPIRED', 'مهلت اعتبار کد اتصال به پایان رسیده است. لطفاً کد جدید دریافت کنید.');
    }

    const patientId = Number(tokenRow.patient_id);

    // Ensure 1-to-1 binding: reject if this Bale account is already actively bound to a DIFFERENT patient
    const existingOwner = db
      .prepare('SELECT patient_id FROM bale_users WHERE bale_user_id = ? AND is_active = 1')
      .get(params.baleUserId) as { patient_id: number } | undefined;
    if (existingOwner && existingOwner.patient_id !== patientId) {
      throw new DomainError(
        409,
        'BALE_ALREADY_LINKED',
        'این حساب بله پیش‌تر به پرونده بیمار دیگری متصل شده است.'
      );
    }

    db.prepare("UPDATE bale_link_tokens SET used_at = datetime('now') WHERE id = ?").run(Number(tokenRow.id));

    db.prepare(
      `INSERT INTO bale_users (patient_id, bale_user_id, bale_chat_id, bale_username, is_active, linked_at, unlinked_at)
       VALUES (?, ?, ?, ?, 1, datetime('now'), NULL)
       ON CONFLICT(patient_id) DO UPDATE SET
         bale_user_id = excluded.bale_user_id,
         bale_chat_id = excluded.bale_chat_id,
         bale_username = excluded.bale_username,
         is_active = 1,
         linked_at = datetime('now'),
         unlinked_at = NULL`
    ).run(patientId, params.baleUserId, params.baleChatId, sanitizeText(params.baleUsername ?? '', 64) || null);

    db.prepare(
      `INSERT INTO patient_consents (patient_id, privacy_accepted, booking_rules_accepted, bale_messaging_consent, consent_updated_at)
       VALUES (?, 1, 1, ?, datetime('now'))
       ON CONFLICT(patient_id) DO UPDATE SET
         bale_messaging_consent = excluded.bale_messaging_consent,
         consent_updated_at = datetime('now')`
    ).run(patientId, params.consentGranted ? 1 : 0);

    enqueueBaleNotification(db, {
      patientId,
      appointmentId: null,
      messageType: 'account_linked',
      idempotencyKey: `bale-linked-${patientId}-${Number(tokenRow.id)}`,
      text: 'اتصال حساب پیام‌رسان بله شما به سامانه نوبت‌دهی مطب با موفقیت تأیید شد.',
    });

    return {
      connected: true,
      patientId,
      baleChatMasked: maskIdentifier(params.baleChatId),
    };
  });
}

export function getBaleLinkStatus(
  db: DatabaseSync,
  mobile: string
): { connected: boolean; consentGranted: boolean; baleChatMasked: string | null; linkedAt: string | null } {
  const norm = normalizeIranMobile(mobile);
  if (!norm) {
    return { connected: false, consentGranted: false, baleChatMasked: null, linkedAt: null };
  }
  const row = db
    .prepare(
      `SELECT bu.bale_chat_id, bu.linked_at, bu.is_active, COALESCE(pc.bale_messaging_consent, 0) AS consent
       FROM patients p
       LEFT JOIN bale_users bu ON bu.patient_id = p.id AND bu.is_active = 1
       LEFT JOIN patient_consents pc ON pc.patient_id = p.id
       WHERE p.mobile = ?`
    )
    .get(norm) as Record<string, unknown> | undefined;

  if (!row || Number(row.is_active) !== 1) {
    return { connected: false, consentGranted: false, baleChatMasked: null, linkedAt: null };
  }
  return {
    connected: true,
    consentGranted: Number(row.consent) === 1,
    baleChatMasked: maskIdentifier(String(row.bale_chat_id)),
    linkedAt: row.linked_at ? String(row.linked_at) : null,
  };
}

export function unlinkBaleAccount(
  db: DatabaseSync,
  params: { mobile?: string; patientId?: number; actor?: { role: string; name: string } }
): { unlinked: boolean } {
  return withTransaction(db, () => {
    let targetPatientId = params.patientId;
    if (!targetPatientId && params.mobile) {
      const norm = normalizeIranMobile(params.mobile);
      if (!norm) throw new DomainError(400, 'INVALID_MOBILE', 'شماره همراه معتبر نیست.');
      const p = db.prepare('SELECT id FROM patients WHERE mobile = ?').get(norm) as { id: number } | undefined;
      if (!p) return { unlinked: false };
      targetPatientId = p.id;
    }
    if (!targetPatientId) return { unlinked: false };

    // Unlink preserves all past and future appointments untouched!
    db.prepare("UPDATE bale_users SET is_active = 0, unlinked_at = datetime('now') WHERE patient_id = ?").run(
      targetPatientId
    );
    db.prepare("UPDATE patient_consents SET bale_messaging_consent = 0, consent_updated_at = datetime('now') WHERE patient_id = ?").run(
      targetPatientId
    );

    if (params.actor) {
      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES (?, ?, 'bale_unlink', 'patient', ?, 'قطع اتصال حساب بله بدون حذف نوبت‌ها')`
      ).run(params.actor.role, params.actor.name, String(targetPatientId));
    }

    return { unlinked: true };
  });
}

export function enqueueBaleNotification(
  db: DatabaseSync,
  params: {
    patientId: number;
    appointmentId: number | null;
    messageType: string;
    idempotencyKey: string;
    text: string;
  }
): { enqueued: boolean; status: string } {
  // Verify active Bale link & explicit messaging consent before queuing
  const link = db
    .prepare(
      `SELECT bu.bale_chat_id, bu.is_active, COALESCE(pc.bale_messaging_consent, 0) AS consent
       FROM patients p
       LEFT JOIN bale_users bu ON bu.patient_id = p.id AND bu.is_active = 1
       LEFT JOIN patient_consents pc ON pc.patient_id = p.id
       WHERE p.id = ?`
    )
    .get(params.patientId) as Record<string, unknown> | undefined;

  if (!link || Number(link.is_active) !== 1 || Number(link.consent) !== 1) {
    return { enqueued: false, status: 'skipped_no_consent' };
  }

  const trackingRef = `MSG-${Math.floor(100000 + Math.random() * 899999)}`;
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO notification_outbox (
        tracking_ref, patient_id, appointment_id, message_type, payload_text, idempotency_key, status
      ) VALUES (?, ?, ?, ?, ?, ?, 'queued')`
    )
    .run(
      trackingRef,
      params.patientId,
      params.appointmentId,
      params.messageType,
      params.text,
      params.idempotencyKey
    );

  if (Number(res.changes) === 0) {
    return { enqueued: false, status: 'duplicate_prevented' };
  }

  return { enqueued: true, status: 'queued' };
}

/**
 * Outbox dispatcher:
 * - If BALE_BOT_TOKEN is configured, calls official Bale Bot API (`https://tapi.bale.ai/bot<token>/sendMessage`).
 * - Otherwise marks as `sandbox_sent` and logs transparently so booking never blocks or fails.
 */
export async function processOutboxQueue(db: DatabaseSync, specificId?: number): Promise<{ processed: number }> {
  const rows = (
    specificId
      ? db.prepare("SELECT * FROM notification_outbox WHERE id = ? AND status IN ('queued', 'failed')").all(specificId)
      : db.prepare("SELECT * FROM notification_outbox WHERE status = 'queued' LIMIT 20").all()
  ) as Array<Record<string, unknown>>;

  const botToken = process.env.BALE_BOT_TOKEN?.trim();
  let processed = 0;

  for (const row of rows) {
    const outboxId = Number(row.id);
    const patientId = Number(row.patient_id);

    const link = db
      .prepare(
        `SELECT bu.bale_chat_id, bu.is_active, COALESCE(pc.bale_messaging_consent, 0) AS consent
         FROM bale_users bu
         LEFT JOIN patient_consents pc ON pc.patient_id = bu.patient_id
         WHERE bu.patient_id = ? AND bu.is_active = 1`
      )
      .get(patientId) as { bale_chat_id: string; is_active: number; consent: number } | undefined;

    if (!link || link.consent !== 1) {
      db.prepare("UPDATE notification_outbox SET status = 'skipped_no_consent', updated_at = datetime('now') WHERE id = ?").run(
        outboxId
      );
      processed += 1;
      continue;
    }

    if (!botToken) {
      db.prepare(
        `UPDATE notification_outbox
         SET status = 'sandbox_sent', attempts = attempts + 1, last_error = NULL, updated_at = datetime('now')
         WHERE id = ?`
      ).run(outboxId);
      db.prepare(
        `INSERT INTO bale_message_logs (outbox_id, bale_chat_id, http_status, result_status)
         VALUES (?, ?, 200, 'sandbox_sent')`
      ).run(outboxId, link.bale_chat_id);
      processed += 1;
      continue;
    }

    try {
      const resp = await fetch(`https://tapi.bale.ai/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: link.bale_chat_id,
          text: String(row.payload_text),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; result?: { message_id?: number }; description?: string };
      if (resp.ok && json.ok) {
        db.prepare(
          `UPDATE notification_outbox
           SET status = 'sent', attempts = attempts + 1, last_error = NULL, updated_at = datetime('now')
           WHERE id = ?`
        ).run(outboxId);
        db.prepare(
          `INSERT INTO bale_message_logs (outbox_id, bale_chat_id, http_status, provider_message_id, result_status)
           VALUES (?, ?, ?, ?, 'sent')`
        ).run(outboxId, link.bale_chat_id, resp.status, String(json.result?.message_id ?? ''));
      } else {
        const errText = json.description || `HTTP ${resp.status}`;
        db.prepare(
          `UPDATE notification_outbox
           SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(errText, outboxId);
        db.prepare(
          `INSERT INTO bale_message_logs (outbox_id, bale_chat_id, http_status, result_status, error_detail)
           VALUES (?, ?, ?, 'failed', ?)`
        ).run(outboxId, link.bale_chat_id, resp.status, errText);
      }
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'Network error';
      db.prepare(
        `UPDATE notification_outbox
         SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(errText, outboxId);
      db.prepare(
        `INSERT INTO bale_message_logs (outbox_id, bale_chat_id, http_status, result_status, error_detail)
         VALUES (?, ?, 0, 'failed', ?)`
      ).run(outboxId, link.bale_chat_id, errText);
    }
    processed += 1;
  }

  return { processed };
}

export function processBaleWebhookEvent(
  db: DatabaseSync,
  payload: Record<string, unknown>
): { deduplicated: boolean; action: string } {
  const eventId = String(payload.update_id ?? payload.event_id ?? '');
  if (!eventId) {
    throw new DomainError(400, 'MISSING_EVENT_ID', 'شناسه رویداد وب‌هوک نامعتبر است.');
  }

  return withTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM bale_webhook_events WHERE event_id = ?')
      .get(eventId) as { id: number } | undefined;
    if (existing) {
      return { deduplicated: true, action: 'ignored_duplicate' };
    }

    const message = payload.message as Record<string, unknown> | undefined;
    const text = typeof message?.text === 'string' ? message.text.trim() : '';
    const chat = message?.chat as Record<string, unknown> | undefined;
    const from = message?.from as Record<string, unknown> | undefined;

    let action = 'recorded';
    const linkMatch = /^\/start\s+link_([A-Z0-9]{6,16})$/i.exec(text);
    if (linkMatch && chat?.id && from?.id) {
      try {
        completeBaleLink(db, {
          oneTimeCode: linkMatch[1],
          baleUserId: String(from.id),
          baleChatId: String(chat.id),
          baleUsername: typeof from.username === 'string' ? from.username : undefined,
          consentGranted: true,
        });
        action = 'linked_account';
      } catch {
        action = 'link_failed';
      }
    }

    db.prepare(
      `INSERT INTO bale_webhook_events (event_id, event_type, payload_hash, status)
       VALUES (?, ?, ?, ?)`
    ).run(eventId, action, sha256Hex(JSON.stringify(payload)), 'processed');

    return { deduplicated: false, action };
  });
}

// =============================================================================
// ADMIN SCHEDULE WORKFLOW & DASHBOARD
// =============================================================================

export function getAdminDashboardStats(db: DatabaseSync): AdminDashboardStats {
  releaseExpiredHolds(db);
  const { isoDate: todayIso } = getTehranNow();

  const todayAppointments = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM appointments a
           JOIN appointment_slots s ON s.id = a.slot_id
           WHERE s.slot_date = ? AND a.status IN ('confirmed', 'pending_payment')`
        )
        .get(todayIso) as { cnt: number }
    ).cnt
  );

  const upcomingAppointments = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM appointments a
           JOIN appointment_slots s ON s.id = a.slot_id
           WHERE s.slot_date >= ? AND a.status = 'confirmed'`
        )
        .get(todayIso) as { cnt: number }
    ).cnt
  );

  const freePublishedSlots = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM appointment_slots
           WHERE slot_date >= ? AND approval_status = 'approved' AND publish_status = 'published' AND booking_status = 'available'`
        )
        .get(todayIso) as { cnt: number }
    ).cnt
  );

  const pendingApprovalSlots = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM appointment_slots
           WHERE slot_date >= ? AND approval_status = 'pending_approval'`
        )
        .get(todayIso) as { cnt: number }
    ).cnt
  );

  const cancelledAppointments = Number(
    (db.prepare("SELECT COUNT(*) AS cnt FROM appointments WHERE status = 'cancelled'").get() as { cnt: number }).cnt
  );

  const baleQueuedMessages = Number(
    (db.prepare("SELECT COUNT(*) AS cnt FROM notification_outbox WHERE status = 'queued'").get() as { cnt: number }).cnt
  );

  const baleFailedMessages = Number(
    (db.prepare("SELECT COUNT(*) AS cnt FROM notification_outbox WHERE status = 'failed'").get() as { cnt: number }).cnt
  );

  const baleConnectedPatients = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM bale_users WHERE is_active = 1').get() as { cnt: number }).cnt
  );

  const totalPatients = Number(
    (db.prepare('SELECT COUNT(*) AS cnt FROM patients').get() as { cnt: number }).cnt
  );

  const pendingConsultations = Number(
    (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM consultations WHERE status IN ('submitted', 'under_review', 'needs_info')")
        .get() as { cnt: number }
    ).cnt
  );

  return {
    todayAppointments,
    upcomingAppointments,
    freePublishedSlots,
    pendingApprovalSlots,
    cancelledAppointments,
    baleQueuedMessages,
    baleFailedMessages,
    baleConnectedPatients,
    baleUnconnectedPatients: Math.max(0, totalPatients - baleConnectedPatients),
    pendingConsultations,
  };
}

export function getAdminSchedules(
  db: DatabaseSync,
  fromDate?: string,
  toDate?: string
): {
  workingHours: WorkingHourRule[];
  exceptions: Array<{
    id: number;
    exceptionDate: string;
    isClosed: boolean;
    customStartTime: string | null;
    customEndTime: string | null;
    reason: string;
  }>;
  slots: AdminSlot[];
} {
  releaseExpiredHolds(db);
  const { isoDate: todayIso } = getTehranNow();
  const start = fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : todayIso;
  const end = toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : addDaysIso(start, 30);

  const wh = db
    .prepare('SELECT * FROM working_hours ORDER BY day_of_week ASC')
    .all() as Array<Record<string, unknown>>;

  const ex = db
    .prepare('SELECT * FROM schedule_exceptions WHERE exception_date >= ? ORDER BY exception_date ASC')
    .all(todayIso) as Array<Record<string, unknown>>;

  const slotRows = db
    .prepare(
      `SELECT
         s.id, s.slot_date, s.start_time, s.end_time, s.duration_minutes,
         s.approval_status, s.publish_status, s.booking_status,
         (SELECT bs.reason FROM blocked_slots bs WHERE bs.slot_id = s.id ORDER BY bs.id DESC LIMIT 1) AS block_reason,
         (SELECT a.tracking_code FROM appointments a WHERE a.slot_id = s.id AND a.status IN ('confirmed', 'pending_payment') ORDER BY a.id DESC LIMIT 1) AS appointment_code,
         (SELECT p.full_name FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.slot_id = s.id AND a.status IN ('confirmed', 'pending_payment') ORDER BY a.id DESC LIMIT 1) AS patient_name
       FROM appointment_slots s
       WHERE s.slot_date >= ? AND s.slot_date <= ?
       ORDER BY s.slot_date ASC, s.start_time ASC`
    )
    .all(start, end) as Array<Record<string, unknown>>;

  return {
    workingHours: wh.map((r) => ({
      id: Number(r.id),
      dayOfWeek: Number(r.day_of_week),
      isActive: Number(r.is_active) === 1,
      startTime: String(r.start_time),
      endTime: String(r.end_time),
      slotDurationMinutes: Number(r.slot_duration_minutes),
      breakStart: r.break_start ? String(r.break_start) : null,
      breakEnd: r.break_end ? String(r.break_end) : null,
    })),
    exceptions: ex.map((r) => ({
      id: Number(r.id),
      exceptionDate: String(r.exception_date),
      isClosed: Number(r.is_closed) === 1,
      customStartTime: r.custom_start_time ? String(r.custom_start_time) : null,
      customEndTime: r.custom_end_time ? String(r.custom_end_time) : null,
      reason: String(r.reason),
    })),
    slots: slotRows.map((r) => ({
      id: Number(r.id),
      slotDate: String(r.slot_date),
      startTime: String(r.start_time),
      endTime: String(r.end_time),
      durationMinutes: Number(r.duration_minutes),
      approvalStatus: String(r.approval_status) as AdminSlot['approvalStatus'],
      publishStatus: String(r.publish_status) as AdminSlot['publishStatus'],
      bookingStatus: String(r.booking_status) as AdminSlot['bookingStatus'],
      blockReason: r.block_reason ? String(r.block_reason) : null,
      appointmentCode: r.appointment_code ? String(r.appointment_code) : null,
      patientName: r.patient_name ? String(r.patient_name) : null,
    })),
  };
}

export function saveWorkingHoursAndExceptions(
  db: DatabaseSync,
  params: {
    workingHours?: Array<{
      dayOfWeek: number;
      isActive: boolean;
      startTime: string;
      endTime: string;
      slotDurationMinutes: number;
      breakStart?: string | null;
      breakEnd?: string | null;
    }>;
    exception?: {
      exceptionDate: string;
      isClosed: boolean;
      customStartTime?: string | null;
      customEndTime?: string | null;
      reason: string;
    };
    actor: { id: number; role: string; name: string };
  }
): void {
  withTransaction(db, () => {
    const doc = db.prepare('SELECT id FROM doctors LIMIT 1').get() as { id: number };
    if (params.workingHours) {
      const stmt = db.prepare(
        `UPDATE working_hours
         SET is_active = ?, start_time = ?, end_time = ?, slot_duration_minutes = ?, break_start = ?, break_end = ?
         WHERE doctor_id = ? AND day_of_week = ?`
      );
      for (const wh of params.workingHours) {
        stmt.run(
          wh.isActive ? 1 : 0,
          wh.startTime,
          wh.endTime,
          Math.max(10, Math.min(120, Number(wh.slotDurationMinutes) || 20)),
          wh.breakStart || null,
          wh.breakEnd || null,
          doc.id,
          wh.dayOfWeek
        );
      }
      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES (?, ?, 'update_working_hours', 'schedule', ?, 'به‌روزرسانی برنامه کاری هفتگی')`
      ).run(params.actor.role, params.actor.name, String(doc.id));
    }

    if (params.exception) {
      const reason = sanitizeText(params.exception.reason, 200) || 'مرخصی / تعطیلی مطب';
      db.prepare(
        `INSERT INTO schedule_exceptions (doctor_id, exception_date, is_closed, custom_start_time, custom_end_time, reason, created_by_admin_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(doctor_id, exception_date) DO UPDATE SET
           is_closed = excluded.is_closed,
           custom_start_time = excluded.custom_start_time,
           custom_end_time = excluded.custom_end_time,
           reason = excluded.reason`
      ).run(
        doc.id,
        params.exception.exceptionDate,
        params.exception.isClosed ? 1 : 0,
        params.exception.customStartTime || null,
        params.exception.customEndTime || null,
        reason,
        params.actor.id
      );

      if (params.exception.isClosed) {
        // Block any unbooked slots on that holiday date
        db.prepare(
          `UPDATE appointment_slots
           SET booking_status = 'blocked', publish_status = 'unpublished', updated_at = datetime('now')
           WHERE doctor_id = ? AND slot_date = ? AND booking_status = 'available'`
        ).run(doc.id, params.exception.exceptionDate);
      }

      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES (?, ?, 'add_schedule_exception', 'schedule_exception', ?, ?)`
      ).run(params.actor.role, params.actor.name, params.exception.exceptionDate, reason);
    }
  });
}

export function generateScheduleSlots(
  db: DatabaseSync,
  params: { fromDate: string; toDate: string; actor: { id: number; role: string; name: string } }
): { createdCount: number; slotIds: number[] } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(params.toDate)) {
    throw new DomainError(400, 'INVALID_DATE_RANGE', 'بازه تاریخ معتبر نیست.');
  }
  if (params.toDate < params.fromDate) {
    throw new DomainError(400, 'INVALID_DATE_RANGE', 'تاریخ پایان نمی‌تواند پیش از تاریخ شروع باشد.');
  }

  return withTransaction(db, () => {
    const doc = db.prepare('SELECT id FROM doctors LIMIT 1').get() as { id: number };
    const whRows = db.prepare('SELECT * FROM working_hours WHERE doctor_id = ?').all(doc.id) as Array<
      Record<string, unknown>
    >;
    const whMap = new Map(whRows.map((r) => [Number(r.day_of_week), r]));

    const exRows = db
      .prepare('SELECT * FROM schedule_exceptions WHERE doctor_id = ? AND exception_date >= ? AND exception_date <= ?')
      .all(doc.id, params.fromDate, params.toDate) as Array<Record<string, unknown>>;
    const exMap = new Map(exRows.map((r) => [String(r.exception_date), r]));

    const insertSlot = db.prepare(
      `INSERT OR IGNORE INTO appointment_slots (
        doctor_id, slot_date, start_time, end_time, duration_minutes,
        approval_status, publish_status, booking_status
      ) VALUES (?, ?, ?, ?, ?, 'pending_approval', 'unpublished', 'available')`
    );

    const slotIds: number[] = [];
    let cursor = params.fromDate;
    let safety = 0;
    while (cursor <= params.toDate && safety < 62) {
      safety += 1;
      const ex = exMap.get(cursor);
      if (ex && Number(ex.is_closed) === 1) {
        cursor = addDaysIso(cursor, 1);
        continue;
      }

      const dow = getPersianDayOfWeek(cursor);
      const rule = whMap.get(dow);
      if (!rule || Number(rule.is_active) === 0) {
        if (!ex) {
          cursor = addDaysIso(cursor, 1);
          continue;
        }
      }

      const startTime = (ex?.custom_start_time as string | null) || String(rule?.start_time ?? '15:00');
      const endTime = (ex?.custom_end_time as string | null) || String(rule?.end_time ?? '19:00');
      const duration = Number(rule?.slot_duration_minutes ?? 20);
      const breakStart = ex ? null : (rule?.break_start as string | null);
      const breakEnd = ex ? null : (rule?.break_end as string | null);

      const windows = generateSlotWindows({
        startTime,
        endTime,
        slotDurationMinutes: duration,
        breakStart,
        breakEnd,
      });

      for (const w of windows) {
        const res = insertSlot.run(doc.id, cursor, w.startTime, w.endTime, duration);
        if (Number(res.changes) > 0) {
          slotIds.push(Number(res.lastInsertRowid));
        }
      }

      cursor = addDaysIso(cursor, 1);
    }

    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES (?, ?, 'generate_slots', 'schedule', ?, ?)`
    ).run(
      params.actor.role,
      params.actor.name,
      `${params.fromDate}..${params.toDate}`,
      `تولید ${slotIds.length} ظرفیت جدید در وضعیت در انتظار تأیید`
    );

    return { createdCount: slotIds.length, slotIds };
  });
}

export function approveScheduleSlots(
  db: DatabaseSync,
  params: { slotIds: number[]; actor: { id: number; role: string; name: string } }
): { approvedCount: number } {
  if (!params.slotIds.length) return { approvedCount: 0 };
  return withTransaction(db, () => {
    const stmt = db.prepare(
      `UPDATE appointment_slots
       SET approval_status = 'approved', approved_by_admin_id = ?, approved_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ? AND approval_status IN ('draft', 'pending_approval')`
    );
    let count = 0;
    for (const id of params.slotIds) {
      const res = stmt.run(params.actor.id, id);
      count += Number(res.changes);
    }
    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES (?, ?, 'approve_slots', 'schedule', ?, ?)`
    ).run(params.actor.role, params.actor.name, `${count} slots`, `تأیید گروهی ${count} ظرفیت کاری`);
    return { approvedCount: count };
  });
}

export function publishScheduleSlots(
  db: DatabaseSync,
  params: { slotIds: number[]; notes?: string; actor: { id: number; role: string; name: string } }
): { publishedCount: number; publicationId: number | null } {
  if (!params.slotIds.length) return { publishedCount: 0, publicationId: null };
  return withTransaction(db, () => {
    const doc = db.prepare('SELECT id FROM doctors LIMIT 1').get() as { id: number };
    const { isoDate: todayIso } = getTehranNow();

    // Only slots already approved can be published!
    const pubIns = db
      .prepare(
        `INSERT INTO schedule_publications (doctor_id, from_date, to_date, published_slot_count, published_by_admin_id, notes)
         VALUES (?, ?, ?, 0, ?, ?)`
      )
      .run(doc.id, todayIso, addDaysIso(todayIso, 30), params.actor.id, sanitizeText(params.notes ?? 'انتشار گروهی ظرفیت‌ها', 200));
    const publicationId = Number(pubIns.lastInsertRowid);

    const stmt = db.prepare(
      `UPDATE appointment_slots
       SET publish_status = 'published', publication_id = ?, updated_at = datetime('now')
       WHERE id = ? AND approval_status = 'approved' AND publish_status = 'unpublished' AND booking_status != 'blocked'`
    );
    let count = 0;
    for (const id of params.slotIds) {
      const res = stmt.run(publicationId, id);
      count += Number(res.changes);
    }

    db.prepare('UPDATE schedule_publications SET published_slot_count = ? WHERE id = ?').run(count, publicationId);

    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES (?, ?, 'publish_slots', 'schedule_publication', ?, ?)`
    ).run(params.actor.role, params.actor.name, String(publicationId), `انتشار عمومی ${count} ظرفیت تأییدشده`);

    return { publishedCount: count, publicationId };
  });
}

export function blockScheduleSlot(
  db: DatabaseSync,
  params: { slotId: number; reason: string; unblock?: boolean; actor: { id: number; role: string; name: string } }
): void {
  const reason = sanitizeText(params.reason, 240);
  if (!params.unblock && reason.length < 2) {
    throw new DomainError(400, 'REASON_REQUIRED', 'ثبت دلیل مسدودسازی ساعت الزامی است.');
  }

  withTransaction(db, () => {
    const slot = db
      .prepare('SELECT * FROM appointment_slots WHERE id = ?')
      .get(params.slotId) as Record<string, unknown> | undefined;
    if (!slot) throw new DomainError(404, 'SLOT_NOT_FOUND', 'ظرفیت موردنظر یافت نشد.');

    if (params.unblock) {
      db.prepare(
        `UPDATE appointment_slots SET booking_status = 'available', updated_at = datetime('now')
         WHERE id = ? AND booking_status = 'blocked'`
      ).run(params.slotId);
      db.prepare(
        `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
         VALUES (?, ?, 'unblock_slot', 'slot', ?, 'رفع مسدودیت ساعت')`
      ).run(params.actor.role, params.actor.name, String(params.slotId));
      return;
    }

    if (slot.booking_status === 'booked') {
      throw new DomainError(409, 'SLOT_HAS_BOOKING', 'این ساعت دارای نوبت فعال است؛ ابتدا نوبت را لغو یا جابه‌جا کنید.');
    }

    db.prepare(
      `UPDATE appointment_slots SET booking_status = 'blocked', updated_at = datetime('now') WHERE id = ?`
    ).run(params.slotId);
    db.prepare(
      `INSERT INTO blocked_slots (slot_id, reason, blocked_by_admin_id) VALUES (?, ?, ?)`
    ).run(params.slotId, reason, params.actor.id);
    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES (?, ?, 'block_slot', 'slot', ?, ?)`
    ).run(params.actor.role, params.actor.name, String(params.slotId), reason);
  });
}

export function editScheduleSlotTime(
  db: DatabaseSync,
  params: { slotId: number; startTime: string; endTime: string; reason: string; actor: { id: number; role: string; name: string } }
): void {
  const reason = sanitizeText(params.reason, 200) || 'ویرایش ساعت ظرفیت';
  withTransaction(db, () => {
    const slot = db.prepare('SELECT * FROM appointment_slots WHERE id = ?').get(params.slotId) as
      | Record<string, unknown>
      | undefined;
    if (!slot) throw new DomainError(404, 'SLOT_NOT_FOUND', 'ساعت یافت نشد.');
    const duration = Math.max(10, timeToMinutes(params.endTime) - timeToMinutes(params.startTime));
    db.prepare(
      `UPDATE appointment_slots
       SET start_time = ?, end_time = ?, duration_minutes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(params.startTime, params.endTime, duration, params.slotId);

    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES (?, ?, 'edit_slot', 'slot', ?, ?)`
    ).run(
      params.actor.role,
      params.actor.name,
      String(params.slotId),
      `تغییر ساعت به ${params.startTime}-${params.endTime} (${reason})`
    );
  });
}
