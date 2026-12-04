import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DomainError } from './bookingEngine';
import {
  addPatientConsultationMessage,
  createConsultation,
  getConsultationAttachmentFile,
  listAdminConsultations,
  lookupConsultation,
  replyToConsultation,
  resolveSafeUploadPath,
  validateAttachmentInput,
} from './consultationEngine';
import { createDatabase } from './db';

// Minimal valid 1x1 PNG binary
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// Minimal valid PDF header bytes
const VALID_PDF_BASE64 = Buffer.from('%PDF-1.4\n%Test medical lab report\n%%EOF\n', 'utf8').toString(
  'base64'
);

test('Consultation creation, privacy lookup, follow-up, and doctor reply with Bale outbox', () => {
  const db = createDatabase(':memory:');
  const tempUploads = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-uploads-'));

  try {
    // 1. Create consultation with valid PDF attachment for Bale-connected sample patient
    const created = createConsultation(db, {
      fullName: 'مریم رضایی',
      mobile: '09120000101',
      topic: 'بارداری و زایمان',
      description: 'سلام خانم دکتر، نتیجه آزمایش هفته ۲۴ را پیوست کرده‌ام. لطفاً راهنمایی بفرمایید.',
      emergencyAck: true,
      baleConsentRequested: true,
      uploadsDir: tempUploads,
      attachments: [
        {
          filename: 'lab_report.pdf',
          mimeType: 'application/pdf',
          contentBase64: VALID_PDF_BASE64,
        },
      ],
    });

    assert.ok(created.trackingCode.startsWith('CS-'));
    assert.equal(created.status, 'submitted');
    assert.equal(created.attachments.length, 1);
    assert.equal(created.attachments[0].mimeType, 'application/pdf');
    assert.equal(created.messages.length, 1);

    // 2. Privacy check: wrong mobile MUST fail lookup and attachment download
    assert.throws(
      () => lookupConsultation(db, { trackingCode: created.trackingCode, mobile: '09129998877' }),
      (err: unknown) => err instanceof DomainError && err.status === 404
    );
    assert.throws(
      () =>
        getConsultationAttachmentFile(db, {
          trackingCode: created.trackingCode,
          attachmentId: created.attachments[0].id,
          isAdmin: false,
          mobile: '09129998877',
          uploadsDir: tempUploads,
        }),
      (err: unknown) => err instanceof DomainError && err.status === 403
    );

    // 3. Valid patient lookup & authorized file download
    const found = lookupConsultation(db, {
      trackingCode: created.trackingCode,
      mobile: '09120000101',
    });
    assert.equal(found.id, created.id);

    const fileInfo = getConsultationAttachmentFile(db, {
      trackingCode: created.trackingCode,
      attachmentId: created.attachments[0].id,
      isAdmin: false,
      mobile: '09120000101',
      uploadsDir: tempUploads,
    });
    assert.ok(fs.existsSync(fileInfo.filePath));
    assert.equal(fileInfo.mimeType, 'application/pdf');

    // 4. Doctor replies & marks answered -> appends thread message + queues Bale notification
    const replied = replyToConsultation(db, {
      trackingCode: created.trackingCode,
      replyText: 'آزمایش شما بررسی شد و در محدوده طبیعی است. لطفاً در ویزیت بعدی حضوری مراجعه کنید.',
      status: 'answered',
      actor: { id: 2, role: 'doctor', name: 'دکتر زینب چائی‌پز' },
    });
    assert.equal(replied.status, 'answered');
    assert.equal(replied.messages.length, 2);
    assert.ok(replied.doctorReply?.includes('محدوده طبیعی'));

    const outboxRows = db
      .prepare("SELECT COUNT(*) AS cnt FROM notification_outbox WHERE message_type = 'consultation_updated'")
      .get() as { cnt: number };
    assert.equal(outboxRows.cnt, 1);

    // 5. Patient follow-up message with PNG attachment
    const updated = addPatientConsultationMessage(db, {
      trackingCode: created.trackingCode,
      mobile: '09120000101',
      body: 'سپاسگزارم خانم دکتر، تصویر برگه سونوگرافی را هم اضافه کردم.',
      uploadsDir: tempUploads,
      attachments: [
        {
          filename: 'sono.png',
          mimeType: 'image/png',
          contentBase64: VALID_PNG_BASE64,
        },
      ],
    });
    assert.equal(updated.messages.length, 3);
    assert.equal(updated.attachments.length, 2);

    // 6. Admin listing returns created consultation
    const adminList = listAdminConsultations(db, { status: 'answered', q: created.trackingCode });
    assert.equal(adminList.length, 1);
  } finally {
    fs.rmSync(tempUploads, { recursive: true, force: true });
  }
});

test('Upload security blocks unsupported MIME, spoofed magic bytes, and path traversal', () => {
  // Unsupported SVG/HTML upload must fail
  assert.throws(
    () =>
      validateAttachmentInput({
        filename: 'evil.svg',
        mimeType: 'image/svg+xml',
        contentBase64: Buffer.from('<svg onload=alert(1)></svg>').toString('base64'),
      }),
    (err: unknown) => err instanceof DomainError && err.code === 'UNSUPPORTED_FILE_TYPE'
  );

  // Spoofed PDF MIME containing HTML script must fail magic-bytes check
  assert.throws(
    () =>
      validateAttachmentInput({
        filename: 'fake.pdf',
        mimeType: 'application/pdf',
        contentBase64: Buffer.from('<script>alert(1)</script>').toString('base64'),
      }),
    (err: unknown) => err instanceof DomainError && err.code === 'INVALID_FILE_SIGNATURE'
  );

  // Path traversal attempts must fail confinement check
  const base = path.resolve(os.tmpdir(), 'clinic-safe-base');
  assert.throws(
    () => resolveSafeUploadPath(base, '../../etc/passwd'),
    (err: unknown) => err instanceof DomainError && err.code === 'INVALID_FILE_REF'
  );
  assert.throws(
    () => resolveSafeUploadPath(base, '../secret.pdf'),
    (err: unknown) => err instanceof DomainError && err.code === 'INVALID_FILE_REF'
  );
});
