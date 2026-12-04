import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { normalizeIranMobile } from '../src/shared/jalali';
import type {
  ConsultationAttachment,
  ConsultationMessage,
  ConsultationRecord,
  ConsultationStatus,
} from '../src/shared/types';
import { DomainError } from './bookingEngine';
import { withTransaction } from './db';
import { generateConsultationCode, sanitizeText } from './security';

export const ALLOWED_UPLOAD_MIME_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB per file
export const MAX_ATTACHMENTS_PER_REQUEST = 3;

export interface RawAttachmentUpload {
  filename: string;
  mimeType: string;
  contentBase64: string;
}

export interface ValidatedAttachment {
  originalName: string;
  mimeType: string;
  ext: string;
  buffer: Buffer;
}

/**
 * Verifies magic bytes match the declared MIME type so spoofed HTML/SVG/script files are always rejected.
 */
export function verifyMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function sanitizeUploadOriginalName(rawName: string): string {
  const base = path.basename(String(rawName || 'document'));
  const cleaned = base.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 120);
  return cleaned || 'medical_document';
}

export function validateAttachmentInput(raw: RawAttachmentUpload): ValidatedAttachment {
  const mimeType = String(raw.mimeType || '').trim().toLowerCase();
  const ext = ALLOWED_UPLOAD_MIME_TYPES[mimeType];
  if (!ext) {
    throw new DomainError(
      400,
      'UNSUPPORTED_FILE_TYPE',
      'فرمت فایل مجاز نیست. تنها تصاویر JPG، PNG، WebP و فایل PDF پشتیبانی می‌شوند.'
    );
  }

  const base64Clean = String(raw.contentBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!base64Clean) {
    throw new DomainError(400, 'EMPTY_FILE', 'فایل پیوست‌شده خالی است.');
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64Clean, 'base64');
  } catch {
    throw new DomainError(400, 'INVALID_FILE_ENCODING', 'کدگذاری فایل نامعتبر است.');
  }

  if (buffer.length === 0) {
    throw new DomainError(400, 'EMPTY_FILE', 'فایل پیوست‌شده خالی است.');
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new DomainError(
      400,
      'FILE_TOO_LARGE',
      'حجم هر مدرک پزشکی نباید بیشتر از ۵ مگابایت باشد.'
    );
  }
  if (!verifyMagicBytes(buffer, mimeType)) {
    throw new DomainError(
      400,
      'INVALID_FILE_SIGNATURE',
      'محتوای واقعی فایل با فرمت مجاز مطابقت ندارد و به دلایل امنیتی رد شد.'
    );
  }

  return {
    originalName: sanitizeUploadOriginalName(raw.filename),
    mimeType,
    ext,
    buffer,
  };
}

export function getUploadsBaseDir(customDir?: string): string {
  const base = path.resolve(customDir || process.env.UPLOADS_DIR?.trim() || 'data/uploads');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

/**
 * Strictly confines any file read/write inside baseDir using path.resolve + trailing path.sep check.
 */
export function resolveSafeUploadPath(baseDir: string, safeFilename: string): string {
  const resolvedBase = path.resolve(baseDir);
  if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp|pdf)$/.test(safeFilename)) {
    throw new DomainError(400, 'INVALID_FILE_REF', 'شناسه فایل نامعتبر است.');
  }
  const target = path.resolve(resolvedBase, safeFilename);
  if (!target.startsWith(resolvedBase + path.sep)) {
    throw new DomainError(403, 'PATH_TRAVERSAL_BLOCKED', 'دسترسی به مسیر خارج از پوشه مجاز مسدود شد.');
  }
  return target;
}

function hydrateConsultation(db: DatabaseSync, row: Record<string, unknown>): ConsultationRecord {
  const id = Number(row.id);
  const attachRows = db
    .prepare(
      `SELECT id, original_name, mime_type, size_bytes, created_at
       FROM consultation_attachments
       WHERE consultation_id = ?
       ORDER BY id ASC`
    )
    .all(id) as Array<Record<string, unknown>>;

  const msgRows = db
    .prepare(
      `SELECT id, sender_role, sender_name, body, created_at
       FROM consultation_messages
       WHERE consultation_id = ?
       ORDER BY id ASC`
    )
    .all(id) as Array<Record<string, unknown>>;

  const attachments: ConsultationAttachment[] = attachRows.map((a) => ({
    id: Number(a.id),
    originalName: String(a.original_name),
    mimeType: String(a.mime_type),
    sizeBytes: Number(a.size_bytes),
    createdAt: String(a.created_at),
  }));

  const messages: ConsultationMessage[] = msgRows.map((m) => ({
    id: Number(m.id),
    senderRole: String(m.sender_role) as ConsultationMessage['senderRole'],
    senderName: String(m.sender_name),
    body: String(m.body),
    createdAt: String(m.created_at),
  }));

  return {
    id,
    trackingCode: String(row.tracking_code),
    patientId: Number(row.patient_id),
    patientName: String(row.patient_name),
    patientMobile: String(row.patient_mobile),
    topic: String(row.topic),
    description: String(row.description),
    status: String(row.status) as ConsultationStatus,
    doctorReply: row.doctor_reply ? String(row.doctor_reply) : null,
    repliedAt: row.replied_at ? String(row.replied_at) : null,
    baleConnected: Number(row.bale_connected) === 1,
    baleConsentGranted: Number(row.bale_consent) === 1,
    attachments,
    messages,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function selectConsultationByCode(db: DatabaseSync, code: string): Record<string, unknown> | undefined {
  return db
    .prepare(
      `SELECT c.*, p.full_name AS patient_name, p.mobile AS patient_mobile,
              CASE WHEN bu.id IS NOT NULL AND bu.is_active = 1 THEN 1 ELSE 0 END AS bale_connected,
              COALESCE(pc.bale_messaging_consent, 0) AS bale_consent
       FROM consultations c
       JOIN patients p ON p.id = c.patient_id
       LEFT JOIN bale_users bu ON bu.patient_id = p.id AND bu.is_active = 1
       LEFT JOIN patient_consents pc ON pc.patient_id = p.id
       WHERE UPPER(c.tracking_code) = UPPER(?)`
    )
    .get(code.trim()) as Record<string, unknown> | undefined;
}

export interface CreateConsultationInput {
  fullName: string;
  mobile: string;
  topic: string;
  description: string;
  emergencyAck: boolean;
  baleConsentRequested?: boolean;
  attachments?: RawAttachmentUpload[];
  uploadsDir?: string;
}

export function createConsultation(
  db: DatabaseSync,
  input: CreateConsultationInput
): ConsultationRecord {
  const fullName = sanitizeText(input.fullName, 120);
  if (fullName.length < 3) {
    throw new DomainError(400, 'INVALID_NAME', 'لطفاً نام و نام خانوادگی معتبر (حداقل ۳ حرف) وارد کنید.');
  }

  const mobile = normalizeIranMobile(input.mobile);
  if (!mobile) {
    throw new DomainError(400, 'INVALID_MOBILE', 'شماره همراه معتبر نیست. مثال صحیح: ۰۹۱۲۳۴۵۶۷۸۹');
  }

  const topic = sanitizeText(input.topic, 140);
  if (topic.length < 3) {
    throw new DomainError(400, 'INVALID_TOPIC', 'لطفاً موضوع مشاوره را انتخاب کنید.');
  }

  const description = sanitizeText(input.description, 1500);
  if (description.length < 20) {
    throw new DomainError(
      400,
      'INVALID_DESCRIPTION',
      'لطفاً شرح درخواست مشاوره را حداقل در ۲۰ نویسه بنویسید.'
    );
  }

  if (!input.emergencyAck) {
    throw new DomainError(
      400,
      'EMERGENCY_ACK_REQUIRED',
      'تأیید آگاهی از غیراورژانسی بودن مشاوره آنلاین الزامی است.'
    );
  }

  const rawAttachments = Array.isArray(input.attachments) ? input.attachments : [];
  if (rawAttachments.length > MAX_ATTACHMENTS_PER_REQUEST) {
    throw new DomainError(
      400,
      'TOO_MANY_ATTACHMENTS',
      'در هر ارسال حداکثر ۳ مدرک پزشکی می‌توانید پیوست کنید.'
    );
  }

  // Validate all files BEFORE touching the database or filesystem
  const validatedFiles = rawAttachments.map((a) => validateAttachmentInput(a));
  const writtenFiles: string[] = [];

  try {
    const baseDir = validatedFiles.length > 0 ? getUploadsBaseDir(input.uploadsDir) : null;
    const savedFileMeta: Array<{
      originalName: string;
      safeFilename: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];

    for (const file of validatedFiles) {
      const safeFilename = `${crypto.randomUUID()}.${file.ext}`;
      const fullPath = resolveSafeUploadPath(baseDir!, safeFilename);
      fs.writeFileSync(fullPath, file.buffer, { mode: 0o600 });
      writtenFiles.push(fullPath);
      savedFileMeta.push({
        originalName: file.originalName,
        safeFilename,
        mimeType: file.mimeType,
        sizeBytes: file.buffer.length,
      });
    }

    const trackingCode = withTransaction(db, () => {
      const doc = db.prepare('SELECT id FROM doctors LIMIT 1').get() as { id: number } | undefined;
      if (!doc) throw new DomainError(500, 'DOCTOR_MISSING', 'اطلاعات مطب یافت نشد.');

      let patient = db
        .prepare('SELECT id FROM patients WHERE mobile = ?')
        .get(mobile) as { id: number } | undefined;

      if (!patient) {
        const ins = db
          .prepare('INSERT INTO patients (full_name, mobile) VALUES (?, ?)')
          .run(fullName, mobile);
        patient = { id: Number(ins.lastInsertRowid) };
      } else {
        db.prepare("UPDATE patients SET full_name = ?, updated_at = datetime('now') WHERE id = ?").run(
          fullName,
          patient.id
        );
      }

      const existingConsent = db
        .prepare('SELECT id, bale_messaging_consent FROM patient_consents WHERE patient_id = ?')
        .get(patient.id) as { id: number; bale_messaging_consent: number } | undefined;

      const baleConsentFlag =
        typeof input.baleConsentRequested === 'boolean'
          ? input.baleConsentRequested
            ? 1
            : 0
          : existingConsent?.bale_messaging_consent ?? 0;

      if (!existingConsent) {
        db.prepare(
          'INSERT INTO patient_consents (patient_id, privacy_accepted, booking_rules_accepted, bale_messaging_consent) VALUES (?, 1, 1, ?)'
        ).run(patient.id, baleConsentFlag);
      } else if (typeof input.baleConsentRequested === 'boolean') {
        db.prepare(
          "UPDATE patient_consents SET bale_messaging_consent = ?, consent_updated_at = datetime('now') WHERE patient_id = ?"
        ).run(baleConsentFlag, patient.id);
      }

      let code = generateConsultationCode();
      while (db.prepare('SELECT 1 FROM consultations WHERE tracking_code = ?').get(code)) {
        code = generateConsultationCode();
      }

      const insConsult = db
        .prepare(
          `INSERT INTO consultations (tracking_code, patient_id, doctor_id, topic, description, status, emergency_ack)
           VALUES (?, ?, ?, ?, ?, 'submitted', 1)`
        )
        .run(code, patient.id, doc.id, topic, description);
      const consultationId = Number(insConsult.lastInsertRowid);

      db.prepare(
        `INSERT INTO consultation_messages (consultation_id, sender_role, sender_name, body)
         VALUES (?, 'patient', ?, ?)`
      ).run(consultationId, fullName, description);

      for (const meta of savedFileMeta) {
        db.prepare(
          `INSERT INTO consultation_attachments (consultation_id, original_name, safe_filename, mime_type, size_bytes)
           VALUES (?, ?, ?, ?, ?)`
        ).run(consultationId, meta.originalName, meta.safeFilename, meta.mimeType, meta.sizeBytes);
      }

      // Enqueue Bale confirmation if patient is connected and consented
      const baleUser = db
        .prepare('SELECT id FROM bale_users WHERE patient_id = ? AND is_active = 1')
        .get(patient.id);

      if (baleUser && baleConsentFlag === 1) {
        const ref = `MSG-${crypto.randomInt(10000, 99999)}`;
        db.prepare(
          `INSERT OR IGNORE INTO notification_outbox (
            tracking_ref, patient_id, appointment_id, message_type, payload_text, idempotency_key, status
          ) VALUES (?, ?, NULL, 'consultation_submitted', ?, ?, 'queued')`
        ).run(
          ref,
          patient.id,
          `درخواست مشاوره آنلاین شما در مطب دکتر زینب چائی‌پز با کد پیگیری ${code} ثبت شد.`,
          `consult-submit-${code}`
        );
      }

      return code;
    });

    const row = selectConsultationByCode(db, trackingCode);
    if (!row) throw new DomainError(500, 'CONSULTATION_CREATE_FAILED', 'خطا در بازیابی درخواست مشاوره.');
    return hydrateConsultation(db, row);
  } catch (err) {
    // Clean up any written files if DB transaction failed
    for (const filePath of writtenFiles) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

export function lookupConsultation(
  db: DatabaseSync,
  params: { trackingCode: string; mobile: string }
): ConsultationRecord {
  const code = sanitizeText(params.trackingCode, 32).toUpperCase();
  const mobile = normalizeIranMobile(params.mobile);

  if (!code) {
    throw new DomainError(400, 'CODE_REQUIRED', 'کد پیگیری مشاوره را وارد کنید.');
  }
  if (!mobile) {
    throw new DomainError(400, 'INVALID_MOBILE', 'برای حفظ محرمانگی، شماره همراه ثبت‌شده را وارد کنید.');
  }

  const row = selectConsultationByCode(db, code);
  if (!row || String(row.patient_mobile) !== mobile) {
    throw new DomainError(
      404,
      'CONSULTATION_NOT_FOUND',
      'درخواست مشاوره‌ای با این کد پیگیری و شماره همراه یافت نشد.'
    );
  }
  return hydrateConsultation(db, row);
}

export function listPatientConsultationsByMobile(
  db: DatabaseSync,
  rawMobile: string
): ConsultationRecord[] {
  const mobile = normalizeIranMobile(rawMobile);
  if (!mobile) return [];
  const rows = db
    .prepare(
      `SELECT c.*, p.full_name AS patient_name, p.mobile AS patient_mobile,
              CASE WHEN bu.id IS NOT NULL AND bu.is_active = 1 THEN 1 ELSE 0 END AS bale_connected,
              COALESCE(pc.bale_messaging_consent, 0) AS bale_consent
       FROM consultations c
       JOIN patients p ON p.id = c.patient_id
       LEFT JOIN bale_users bu ON bu.patient_id = p.id AND bu.is_active = 1
       LEFT JOIN patient_consents pc ON pc.patient_id = p.id
       WHERE p.mobile = ?
       ORDER BY c.id DESC
       LIMIT 30`
    )
    .all(mobile) as Array<Record<string, unknown>>;

  return rows.map((r) => hydrateConsultation(db, r));
}

export function addPatientConsultationMessage(
  db: DatabaseSync,
  params: {
    trackingCode: string;
    mobile: string;
    body: string;
    attachments?: RawAttachmentUpload[];
    uploadsDir?: string;
  }
): ConsultationRecord {
  const consultation = lookupConsultation(db, {
    trackingCode: params.trackingCode,
    mobile: params.mobile,
  });

  if (consultation.status === 'closed') {
    throw new DomainError(409, 'CONSULTATION_CLOSED', 'این پرونده مشاوره بسته شده است. لطفاً درخواست جدید ثبت کنید.');
  }

  const body = sanitizeText(params.body, 1500);
  const rawAttachments = Array.isArray(params.attachments) ? params.attachments : [];
  if (body.length < 5 && rawAttachments.length === 0) {
    throw new DomainError(400, 'MESSAGE_REQUIRED', 'لطفاً متن پیام یا مدرک جدید را وارد کنید.');
  }
  if (rawAttachments.length > MAX_ATTACHMENTS_PER_REQUEST) {
    throw new DomainError(400, 'TOO_MANY_ATTACHMENTS', 'در هر ارسال حداکثر ۳ فایل مجاز است.');
  }

  const validatedFiles = rawAttachments.map((a) => validateAttachmentInput(a));
  const writtenFiles: string[] = [];

  try {
    const baseDir = validatedFiles.length > 0 ? getUploadsBaseDir(params.uploadsDir) : null;
    const savedMeta: Array<{
      originalName: string;
      safeFilename: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];

    for (const file of validatedFiles) {
      const safeFilename = `${crypto.randomUUID()}.${file.ext}`;
      const fullPath = resolveSafeUploadPath(baseDir!, safeFilename);
      fs.writeFileSync(fullPath, file.buffer, { mode: 0o600 });
      writtenFiles.push(fullPath);
      savedMeta.push({
        originalName: file.originalName,
        safeFilename,
        mimeType: file.mimeType,
        sizeBytes: file.buffer.length,
      });
    }

    withTransaction(db, () => {
      if (body.length > 0) {
        db.prepare(
          `INSERT INTO consultation_messages (consultation_id, sender_role, sender_name, body)
           VALUES (?, 'patient', ?, ?)`
        ).run(consultation.id, consultation.patientName, body);
      }

      for (const meta of savedMeta) {
        db.prepare(
          `INSERT INTO consultation_attachments (consultation_id, original_name, safe_filename, mime_type, size_bytes)
           VALUES (?, ?, ?, ?, ?)`
        ).run(consultation.id, meta.originalName, meta.safeFilename, meta.mimeType, meta.sizeBytes);
      }

      const nextStatus: ConsultationStatus =
        consultation.status === 'needs_info' ? 'under_review' : consultation.status;
      db.prepare("UPDATE consultations SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
        nextStatus,
        consultation.id
      );
    });

    const refreshed = selectConsultationByCode(db, consultation.trackingCode)!;
    return hydrateConsultation(db, refreshed);
  } catch (err) {
    for (const filePath of writtenFiles) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // ignore
      }
    }
    throw err;
  }
}

export function getConsultationAttachmentFile(
  db: DatabaseSync,
  params: {
    trackingCode: string;
    attachmentId: number;
    isAdmin: boolean;
    mobile?: string;
    uploadsDir?: string;
  }
): { filePath: string; mimeType: string; originalName: string } {
  const row = selectConsultationByCode(db, params.trackingCode);
  if (!row) {
    throw new DomainError(404, 'CONSULTATION_NOT_FOUND', 'پرونده مشاوره یافت نشد.');
  }

  if (!params.isAdmin) {
    const mobile = normalizeIranMobile(params.mobile || '');
    if (!mobile || String(row.patient_mobile) !== mobile) {
      throw new DomainError(403, 'UNAUTHORIZED_ATTACHMENT', 'دسترسی به این مدرک تنها با کد پیگیری و شماره همراه معتبر امکان‌پذیر است.');
    }
  }

  const att = db
    .prepare(
      `SELECT original_name, safe_filename, mime_type
       FROM consultation_attachments
       WHERE id = ? AND consultation_id = ?`
    )
    .get(params.attachmentId, Number(row.id)) as
    | { original_name: string; safe_filename: string; mime_type: string }
    | undefined;

  if (!att) {
    throw new DomainError(404, 'ATTACHMENT_NOT_FOUND', 'مدرک موردنظر یافت نشد.');
  }

  const baseDir = getUploadsBaseDir(params.uploadsDir);
  const filePath = resolveSafeUploadPath(baseDir, att.safe_filename);
  if (!fs.existsSync(filePath)) {
    throw new DomainError(404, 'ATTACHMENT_FILE_MISSING', 'فایل مدرک در سرور یافت نشد.');
  }

  return {
    filePath,
    mimeType: att.mime_type,
    originalName: sanitizeUploadOriginalName(att.original_name),
  };
}

export function listAdminConsultations(
  db: DatabaseSync,
  filters: { status?: string; q?: string }
): ConsultationRecord[] {
  let sql = `
    SELECT c.*, p.full_name AS patient_name, p.mobile AS patient_mobile,
           CASE WHEN bu.id IS NOT NULL AND bu.is_active = 1 THEN 1 ELSE 0 END AS bale_connected,
           COALESCE(pc.bale_messaging_consent, 0) AS bale_consent
    FROM consultations c
    JOIN patients p ON p.id = c.patient_id
    LEFT JOIN bale_users bu ON bu.patient_id = p.id AND bu.is_active = 1
    LEFT JOIN patient_consents pc ON pc.patient_id = p.id
    WHERE 1=1
  `;
  const params: string[] = [];

  if (filters.status && filters.status !== 'all') {
    sql += ' AND c.status = ?';
    params.push(filters.status);
  }
  if (filters.q && filters.q.trim()) {
    const like = `%${filters.q.trim()}%`;
    sql += ' AND (c.tracking_code LIKE ? OR p.full_name LIKE ? OR p.mobile LIKE ? OR c.topic LIKE ?)';
    params.push(like, like, like, like);
  }
  sql += ' ORDER BY c.id DESC LIMIT 100';

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => hydrateConsultation(db, r));
}

export function replyToConsultation(
  db: DatabaseSync,
  params: {
    trackingCode: string;
    replyText: string;
    status: ConsultationStatus;
    actor: { id: number; role: string; name: string };
  }
): ConsultationRecord {
  const validStatuses: ConsultationStatus[] = [
    'submitted',
    'under_review',
    'needs_info',
    'answered',
    'closed',
  ];
  if (!validStatuses.includes(params.status)) {
    throw new DomainError(400, 'INVALID_STATUS', 'وضعیت مشاوره نامعتبر است.');
  }

  const replyText = sanitizeText(params.replyText, 2000);
  if (params.status === 'answered' && replyText.length < 5) {
    throw new DomainError(400, 'REPLY_REQUIRED', 'برای ثبت وضعیت «پاسخ داده‌شده»، نوشتن متن پاسخ الزامی است.');
  }

  const row = selectConsultationByCode(db, params.trackingCode);
  if (!row) {
    throw new DomainError(404, 'CONSULTATION_NOT_FOUND', 'درخواست مشاوره یافت نشد.');
  }

  const consultationId = Number(row.id);
  const patientId = Number(row.patient_id);
  const trackingCode = String(row.tracking_code);
  const senderRole = params.actor.role === 'secretary' ? 'secretary' : 'doctor';

  withTransaction(db, () => {
    if (replyText.length > 0) {
      db.prepare(
        `INSERT INTO consultation_messages (consultation_id, sender_role, sender_name, body)
         VALUES (?, ?, ?, ?)`
      ).run(consultationId, senderRole, params.actor.name, replyText);
    }

    db.prepare(
      `UPDATE consultations
       SET status = ?,
           doctor_reply = CASE WHEN ? != '' THEN ? ELSE doctor_reply END,
           replied_at = CASE WHEN ? != '' THEN datetime('now') ELSE replied_at END,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(params.status, replyText, replyText, replyText, consultationId);

    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES (?, ?, 'reply_consultation', 'consultation', ?, ?)`
    ).run(
      params.actor.role,
      params.actor.name,
      trackingCode,
      `تغییر وضعیت مشاوره به ${params.status}`
    );

    // Notify via Bale Outbox only if patient is connected and consented (no clinical text leaked in notification!)
    const hasBale = Number(row.bale_connected) === 1;
    const hasConsent = Number(row.bale_consent) === 1;
    if (hasBale && hasConsent && (params.status === 'answered' || params.status === 'needs_info')) {
      const ref = `MSG-${crypto.randomInt(10000, 99999)}`;
      const msgText =
        params.status === 'answered'
          ? `پاسخ درخواست مشاوره شما با کد پیگیری ${trackingCode} در سامانه مطب دکتر زینب چائی‌پز ثبت شد.`
          : `برای بررسی دقیق‌تر درخواست مشاوره ${trackingCode}، تکمیل اطلاعات یا ارسال مدرک در سامانه موردنیاز است.`;
      db.prepare(
        `INSERT OR IGNORE INTO notification_outbox (
          tracking_ref, patient_id, appointment_id, message_type, payload_text, idempotency_key, status
        ) VALUES (?, ?, NULL, 'consultation_updated', ?, ?, 'queued')`
      ).run(ref, patientId, msgText, `consult-reply-${trackingCode}-${Date.now()}`);
    }
  });

  const refreshed = selectConsultationByCode(db, trackingCode)!;
  return hydrateConsultation(db, refreshed);
}
