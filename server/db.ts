import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { addDaysIso, generateSlotWindows, getPersianDayOfWeek, getTehranNow } from '../src/shared/jalali';

export function createDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  runMigrations(db);
  seedInitialData(db);
  return db;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error if transaction was already closed
    }
    throw err;
  }
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doctors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      specialty TEXT NOT NULL,
      medical_council_code TEXT NOT NULL DEFAULT '',
      is_sample_profile INTEGER NOT NULL DEFAULT 1,
      bio TEXT NOT NULL DEFAULT '',
      clinic_name TEXT NOT NULL,
      clinic_address TEXT NOT NULL,
      clinic_phone TEXT NOT NULL,
      visit_instructions TEXT NOT NULL DEFAULT '',
      cancellation_hours_limit INTEGER NOT NULL DEFAULT 4,
      online_payment_enabled INTEGER NOT NULL DEFAULT 1,
      in_person_payment_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      duration_minutes INTEGER NOT NULL DEFAULT 20,
      fee_toman INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL UNIQUE,
      national_code_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_patients_mobile ON patients(mobile);

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('super_admin', 'doctor', 'secretary')),
      password_hash TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS working_hours (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
      is_active INTEGER NOT NULL DEFAULT 1,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      slot_duration_minutes INTEGER NOT NULL DEFAULT 20,
      break_start TEXT,
      break_end TEXT,
      UNIQUE (doctor_id, day_of_week)
    );

    CREATE TABLE IF NOT EXISTS schedule_exceptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      exception_date TEXT NOT NULL,
      is_closed INTEGER NOT NULL DEFAULT 1,
      custom_start_time TEXT,
      custom_end_time TEXT,
      reason TEXT NOT NULL DEFAULT '',
      created_by_admin_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (doctor_id, exception_date)
    );

    CREATE TABLE IF NOT EXISTS schedule_publications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      from_date TEXT NOT NULL,
      to_date TEXT NOT NULL,
      published_slot_count INTEGER NOT NULL DEFAULT 0,
      published_by_admin_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS appointment_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      slot_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 20,
      approval_status TEXT NOT NULL DEFAULT 'pending_approval'
        CHECK (approval_status IN ('draft', 'pending_approval', 'approved', 'rejected')),
      publish_status TEXT NOT NULL DEFAULT 'unpublished'
        CHECK (publish_status IN ('unpublished', 'published')),
      booking_status TEXT NOT NULL DEFAULT 'available'
        CHECK (booking_status IN ('available', 'held', 'booked', 'blocked')),
      hold_token TEXT,
      hold_expires_at TEXT,
      approved_by_admin_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
      approved_at TEXT,
      publication_id INTEGER REFERENCES schedule_publications(id) ON DELETE SET NULL,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (doctor_id, slot_date, start_time)
    );
    CREATE INDEX IF NOT EXISTS idx_slots_availability
      ON appointment_slots(doctor_id, slot_date, approval_status, publish_status, booking_status);

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tracking_code TEXT NOT NULL UNIQUE,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
      slot_id INTEGER NOT NULL REFERENCES appointment_slots(id) ON DELETE RESTRICT,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      status TEXT NOT NULL DEFAULT 'confirmed'
        CHECK (status IN ('pending_payment', 'confirmed', 'cancelled', 'rescheduled', 'completed', 'no_show')),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('in_person', 'online')),
      payment_status TEXT NOT NULL DEFAULT 'unpaid'
        CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refunded')),
      channel TEXT NOT NULL DEFAULT 'website'
        CHECK (channel IN ('website', 'bale_miniapp', 'admin')),
      patient_notes TEXT,
      cancel_reason TEXT,
      cancelled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments(patient_id);
    CREATE INDEX IF NOT EXISTS idx_appointments_slot ON appointments(slot_id);
    CREATE INDEX IF NOT EXISTS idx_appointments_tracking ON appointments(tracking_code);

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      amount_toman INTEGER NOT NULL DEFAULT 0,
      method TEXT NOT NULL CHECK (method IN ('in_person', 'online')),
      status TEXT NOT NULL DEFAULT 'unpaid'
        CHECK (status IN ('unpaid', 'pending', 'paid', 'failed', 'refunded')),
      gateway_name TEXT NOT NULL DEFAULT 'sandbox_gateway',
      authority_token TEXT UNIQUE,
      ref_id TEXT,
      verified_at TEXT,
      failure_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_payments_appointment ON payments(appointment_id);

    CREATE TABLE IF NOT EXISTS blocked_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id INTEGER NOT NULL REFERENCES appointment_slots(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      blocked_by_admin_id INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bale_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
      bale_user_id TEXT NOT NULL UNIQUE,
      bale_chat_id TEXT NOT NULL,
      bale_username TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      linked_at TEXT NOT NULL DEFAULT (datetime('now')),
      unlinked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_bale_users_patient ON bale_users(patient_id);

    CREATE TABLE IF NOT EXISTS bale_link_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_bale_link_tokens_hash ON bale_link_tokens(token_hash);

    CREATE TABLE IF NOT EXISTS bale_webhook_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now')),
      status TEXT NOT NULL DEFAULT 'processed'
    );

    CREATE TABLE IF NOT EXISTS notification_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tracking_ref TEXT NOT NULL UNIQUE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      message_type TEXT NOT NULL,
      payload_text TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'sent', 'failed', 'skipped_no_consent', 'sandbox_sent')),
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      last_error TEXT,
      next_retry_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_status ON notification_outbox(status, next_retry_at);

    CREATE TABLE IF NOT EXISTS bale_message_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      outbox_id INTEGER NOT NULL REFERENCES notification_outbox(id) ON DELETE CASCADE,
      bale_chat_id TEXT,
      http_status INTEGER,
      provider_message_id TEXT,
      result_status TEXT NOT NULL,
      error_detail TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patient_consents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
      privacy_accepted INTEGER NOT NULL DEFAULT 0,
      booking_rules_accepted INTEGER NOT NULL DEFAULT 0,
      bale_messaging_consent INTEGER NOT NULL DEFAULT 0,
      consent_updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS appointment_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      actor_type TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_role TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT NOT NULL UNIQUE,
      endpoint TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS consultations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tracking_code TEXT NOT NULL UNIQUE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      topic TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'submitted'
        CHECK (status IN ('submitted', 'under_review', 'needs_info', 'answered', 'closed')),
      doctor_reply TEXT,
      replied_at TEXT,
      emergency_ack INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_consultations_patient ON consultations(patient_id);
    CREATE INDEX IF NOT EXISTS idx_consultations_status ON consultations(status);

    CREATE TABLE IF NOT EXISTS consultation_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consultation_id INTEGER NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL CHECK (sender_role IN ('patient', 'doctor', 'secretary')),
      sender_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_consultation_messages_cid ON consultation_messages(consultation_id);

    CREATE TABLE IF NOT EXISTS consultation_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consultation_id INTEGER NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
      original_name TEXT NOT NULL,
      safe_filename TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_consultation_attachments_cid ON consultation_attachments(consultation_id);
  `);
}

function seedInitialData(db: DatabaseSync): void {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM doctors').get() as { cnt: number };
  if (existing.cnt > 0) return;

  withTransaction(db, () => {
    // 1. Verified Dr. Zeinab Chaipaz clinic profile (unverified operational details transparently marked as editable in Admin Settings)
    db.prepare(`
      INSERT INTO doctors (
        full_name, specialty, medical_council_code, is_sample_profile, bio,
        clinic_name, clinic_address, clinic_phone, visit_instructions,
        cancellation_hours_limit, online_payment_enabled, in_person_payment_enabled
      ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, 4, 1, 1)
    `).run(
      'دکتر زینب چائی‌پز',
      'متخصص و جراح زنان، زایمان و نازایی',
      'در انتظار تأیید نهایی مطب',
      'دکتر زینب چائی‌پز، متخصص و جراح زنان، زایمان و نازایی در بندرعباس هستند. حوزه فعالیت ایشان شامل مراقبت‌های تخصصی زنان، بارداری و زایمان، بررسی و درمان ناباروری و خدمات زیبایی و ترمیمی زنان است. هدف این سامانه کوتاه‌کردن مسیر مراجعه، ثبت آرام و دقیق نوبت حضوری و پیگیری شفاف مشاوره آنلاین است.',
      'مطب تخصصی دکتر زینب چائی‌پز',
      'بندرعباس — نشانی دقیق در انتظار تأیید نهایی مطب (قابل ویرایش در پنل مدیریت)',
      'در انتظار تأیید نهایی مطب',
      'لطفاً مدارک و آزمایش‌های قبلی، سابقه دارویی و هر گزارش پزشکی مرتبط را هنگام مراجعه همراه داشته باشید. زمان نهایی پس از ثبت در سامانه قابل پیگیری است و امکان لغو یا جابه‌جایی تا ۴ ساعت پیش از ویزیت فراهم است.'
    );

    const doctor = db.prepare('SELECT id FROM doctors LIMIT 1').get() as { id: number };
    const doctorId = doctor.id;

    // 2. Verified Service Areas from drzeinab.y-dabirinezhad.ir (fees set to 0 = announced by clinic; editable in Admin)
    const insertService = db.prepare(`
      INSERT INTO services (doctor_id, title, description, duration_minutes, fee_toman, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `);
    insertService.run(
      doctorId,
      'زنان و مراقبت‌های تخصصی',
      'ویزیت و معاینه تخصصی، بررسی علائم و شکایات شایع زنان و مراقبت‌های دوره‌ای و پیگیری.',
      20,
      0,
      1
    );
    insertService.run(
      doctorId,
      'بارداری و زایمان',
      'همراهی در دوران بارداری، مراقبت‌های دوره‌ای مادر و جنین، آمادگی زایمان و مراقبت‌های پس از زایمان.',
      20,
      0,
      2
    );
    insertService.run(
      doctorId,
      'نازایی و درمان ناباروری',
      'ارزیابی اولیه علل ناباروری، بررسی آزمایش‌ها و پیگیری گام‌به‌گام مسیر درمان تا شروع بارداری.',
      20,
      0,
      3
    );
    insertService.run(
      doctorId,
      'زیبایی و ترمیمی زنان',
      'جلسه مشاوره و ارزیابی اولیه برای خدمات زیبایی و ترمیمی با توضیح شفاف گزینه‌ها و محدودیت‌ها.',
      20,
      0,
      4
    );
    insertService.run(
      doctorId,
      'نمی‌دانم / نیاز به راهنمایی',
      'اگر مطمئن نیستید کدام خدمت مناسب شرایط شماست، این گزینه را انتخاب کنید تا مطب راهنمایی نماید.',
      20,
      0,
      5
    );

    // 3. Admin users (passwords remain NULL until claimed in first-run setup or overridden by env vars)
    const insertAdmin = db.prepare(`
      INSERT INTO admin_users (username, full_name, role, password_hash, is_active)
      VALUES (?, ?, ?, NULL, 1)
    `);
    insertAdmin.run('admin', 'مدیر اصلی سامانه', 'super_admin');
    insertAdmin.run('doctor', 'دکتر زینب چائی‌پز', 'doctor');
    insertAdmin.run('secretary', 'منشی مطب', 'secretary');

    // 4. Default working hours: Saturday(0) to Wednesday(4) 15:00-19:00 with break 17:00-17:20; Thursday(5) 10:00-13:00; Friday(6) closed
    const insertWh = db.prepare(`
      INSERT INTO working_hours (doctor_id, day_of_week, is_active, start_time, end_time, slot_duration_minutes, break_start, break_end)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (let day = 0; day <= 6; day += 1) {
      if (day <= 4) {
        insertWh.run(doctorId, day, 1, '15:00', '19:00', 20, '17:00', '17:20');
      } else if (day === 5) {
        insertWh.run(doctorId, day, 1, '10:00', '13:00', 20, null, null);
      } else {
        insertWh.run(doctorId, day, 0, '10:00', '13:00', 20, null, null);
      }
    }

    // 5. Generate initial slots for next 14 days (days 0..10 approved+published, days 11..13 pending_approval)
    const { isoDate: todayIso } = getTehranNow();
    const pubInfo = db
      .prepare(
        `INSERT INTO schedule_publications (doctor_id, from_date, to_date, published_slot_count, notes)
         VALUES (?, ?, ?, 0, 'انتشار اولیه برنامه کاری مطب')`
      )
      .run(doctorId, todayIso, addDaysIso(todayIso, 10));
    const publicationId = Number(pubInfo.lastInsertRowid);

    const whRows = db
      .prepare('SELECT * FROM working_hours WHERE doctor_id = ?')
      .all(doctorId) as Array<{
      day_of_week: number;
      is_active: number;
      start_time: string;
      end_time: string;
      slot_duration_minutes: number;
      break_start: string | null;
      break_end: string | null;
    }>;
    const whMap = new Map(whRows.map((r) => [r.day_of_week, r]));

    const insertSlot = db.prepare(`
      INSERT OR IGNORE INTO appointment_slots (
        doctor_id, slot_date, start_time, end_time, duration_minutes,
        approval_status, publish_status, booking_status, publication_id, approved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'available', ?, ?)
    `);

    let publishedCount = 0;
    const sampleSlotIds: number[] = [];

    for (let offset = 0; offset <= 13; offset += 1) {
      const iso = addDaysIso(todayIso, offset);
      const dow = getPersianDayOfWeek(iso);
      const rule = whMap.get(dow);
      if (!rule || rule.is_active === 0) continue;

      const windows = generateSlotWindows({
        startTime: rule.start_time,
        endTime: rule.end_time,
        slotDurationMinutes: rule.slot_duration_minutes,
        breakStart: rule.break_start,
        breakEnd: rule.break_end,
      });

      const isPublishedBatch = offset <= 10;
      for (const w of windows) {
        const res = insertSlot.run(
          doctorId,
          iso,
          w.startTime,
          w.endTime,
          rule.slot_duration_minutes,
          isPublishedBatch ? 'approved' : 'pending_approval',
          isPublishedBatch ? 'published' : 'unpublished',
          isPublishedBatch ? publicationId : null,
          isPublishedBatch ? new Date().toISOString() : null
        );
        if (isPublishedBatch && res.changes > 0) {
          publishedCount += 1;
          if (sampleSlotIds.length < 3) {
            sampleSlotIds.push(Number(res.lastInsertRowid));
          }
        }
      }
    }

    db.prepare('UPDATE schedule_publications SET published_slot_count = ? WHERE id = ?').run(
      publishedCount,
      publicationId
    );

    // 6. Seed 2 deterministic sample appointments & 2 sample online consultations
    const serviceRow = db.prepare('SELECT id, fee_toman FROM services WHERE doctor_id = ? ORDER BY sort_order LIMIT 1').get(doctorId) as {
      id: number;
      fee_toman: number;
    };

    if (sampleSlotIds.length >= 2) {
      // Sample patient 1 (with Bale connected + consent)
      const p1 = db
        .prepare("INSERT INTO patients (full_name, mobile) VALUES ('مریم رضایی (نمونه)', '09120000101')")
        .run();
      const p1Id = Number(p1.lastInsertRowid);
      db.prepare(
        'INSERT INTO patient_consents (patient_id, privacy_accepted, booking_rules_accepted, bale_messaging_consent) VALUES (?, 1, 1, 1)'
      ).run(p1Id);
      db.prepare(
        "INSERT INTO bale_users (patient_id, bale_user_id, bale_chat_id, bale_username, is_active) VALUES (?, 'bale_sample_101', 'chat_sample_101', 'maryam_sample', 1)"
      ).run(p1Id);

      db.prepare("UPDATE appointment_slots SET booking_status = 'booked' WHERE id = ?").run(sampleSlotIds[0]);
      const a1 = db
        .prepare(
          `INSERT INTO appointments (tracking_code, doctor_id, service_id, slot_id, patient_id, status, payment_method, payment_status, channel)
           VALUES ('NV-1405-1001', ?, ?, ?, ?, 'confirmed', 'in_person', 'unpaid', 'bale_miniapp')`
        )
        .run(doctorId, serviceRow.id, sampleSlotIds[0], p1Id);
      const a1Id = Number(a1.lastInsertRowid);
      db.prepare(
        `INSERT INTO payments (appointment_id, amount_toman, method, status, gateway_name)
         VALUES (?, ?, 'in_person', 'unpaid', 'in_person')`
      ).run(a1Id, serviceRow.fee_toman);
      db.prepare(
        `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
         VALUES (?, 'created', 'patient', 'ثبت نوبت نمونه از طریق مینی‌اپ بله')`
      ).run(a1Id);

      const out1 = db
        .prepare(
          `INSERT INTO notification_outbox (tracking_ref, patient_id, appointment_id, message_type, payload_text, idempotency_key, status, attempts)
           VALUES ('MSG-1001', ?, ?, 'appointment_confirmed', 'نوبت شما در مطب دکتر زینب چائی‌پز با کد پیگیری NV-1405-1001 ثبت شد.', 'seed-confirm-1001', 'sandbox_sent', 1)`
        )
        .run(p1Id, a1Id);
      db.prepare(
        `INSERT INTO bale_message_logs (outbox_id, bale_chat_id, http_status, result_status)
         VALUES (?, 'chat_sample_101', 200, 'sandbox_sent')`
      ).run(Number(out1.lastInsertRowid));

      // Sample patient 2 (website booking without Bale)
      const p2 = db
        .prepare("INSERT INTO patients (full_name, mobile) VALUES ('سارا کریمی (نمونه)', '09120000102')")
        .run();
      const p2Id = Number(p2.lastInsertRowid);
      db.prepare(
        'INSERT INTO patient_consents (patient_id, privacy_accepted, booking_rules_accepted, bale_messaging_consent) VALUES (?, 1, 1, 0)'
      ).run(p2Id);
      db.prepare("UPDATE appointment_slots SET booking_status = 'booked' WHERE id = ?").run(sampleSlotIds[1]);
      const a2 = db
        .prepare(
          `INSERT INTO appointments (tracking_code, doctor_id, service_id, slot_id, patient_id, status, payment_method, payment_status, channel)
           VALUES ('NV-1405-1002', ?, ?, ?, ?, 'confirmed', 'in_person', 'unpaid', 'website')`
        )
        .run(doctorId, serviceRow.id, sampleSlotIds[1], p2Id);
      const a2Id = Number(a2.lastInsertRowid);
      db.prepare(
        `INSERT INTO payments (appointment_id, amount_toman, method, status, gateway_name)
         VALUES (?, ?, 'in_person', 'unpaid', 'in_person')`
      ).run(a2Id, serviceRow.fee_toman);
      db.prepare(
        `INSERT INTO appointment_logs (appointment_id, event_type, actor_type, note)
         VALUES (?, 'created', 'patient', 'ثبت نوبت نمونه از وب‌سایت')`
      ).run(a2Id);

      // Seed one failed outbox message so admin can test Retry workflow
      db.prepare(
        `INSERT INTO notification_outbox (tracking_ref, patient_id, appointment_id, message_type, payload_text, idempotency_key, status, attempts, last_error)
         VALUES ('MSG-1002', ?, ?, 'appointment_reminder', 'یادآوری نوبت مطب دکتر زینب چائی‌پز با کد پیگیری NV-1405-1001', 'seed-reminder-1002', 'failed', 1, 'خطای موقت شبکه در حالت آزمایشی — آماده تلاش مجدد')`
      ).run(p1Id, a1Id);

      // Seed 2 deterministic sample online consultations
      const c1 = db
        .prepare(
          `INSERT INTO consultations (tracking_code, patient_id, doctor_id, topic, description, status, doctor_reply, replied_at, emergency_ack)
           VALUES ('CS-1405-2001', ?, ?, 'بارداری و زایمان', 'سلام خانم دکتر، در هفته بیستم بارداری هستم و می‌خواستم بپرسم برای ویزیت دوره‌ای آینده کدام آزمایش‌ها را همراه بیاورم؟', 'answered', 'سلام و وقت بخیر. لطفاً نتایج سونوگرافی آنومالی، آزمایش خون اخیر و دفترچه مراقبت‌های بارداری را در مراجعه حضوری همراه داشته باشید. در صورت وجود هرگونه علامت غیرعادی منتظر نوبت نمانید.', datetime('now'), 1)`
        )
        .run(p1Id, doctorId);
      const c1Id = Number(c1.lastInsertRowid);
      db.prepare(
        `INSERT INTO consultation_messages (consultation_id, sender_role, sender_name, body)
         VALUES (?, 'patient', 'مریم رضایی (نمونه)', 'سلام خانم دکتر، در هفته بیستم بارداری هستم و می‌خواستم بپرسم برای ویزیت دوره‌ای آینده کدام آزمایش‌ها را همراه بیاورم؟')`
      ).run(c1Id);
      db.prepare(
        `INSERT INTO consultation_messages (consultation_id, sender_role, sender_name, body)
         VALUES (?, 'doctor', 'دکتر زینب چائی‌پز', 'سلام و وقت بخیر. لطفاً نتایج سونوگرافی آنومالی، آزمایش خون اخیر و دفترچه مراقبت‌های بارداری را در مراجعه حضوری همراه داشته باشید. در صورت وجود هرگونه علامت غیرعادی منتظر نوبت نمانید.')`
      ).run(c1Id);

      const c2 = db
        .prepare(
          `INSERT INTO consultations (tracking_code, patient_id, doctor_id, topic, description, status, emergency_ack)
           VALUES ('CS-1405-2002', ?, ?, 'نازایی و درمان ناباروری', 'سلام، برای مشاوره اولیه و ارزیابی مسیر درمان ناباروری قصد مراجعه داریم. آیا نیاز است پیش از اولین ویزیت آزمایش خاصی انجام شود؟', 'under_review', 1)`
        )
        .run(p2Id, doctorId);
      const c2Id = Number(c2.lastInsertRowid);
      db.prepare(
        `INSERT INTO consultation_messages (consultation_id, sender_role, sender_name, body)
         VALUES (?, 'patient', 'سارا کریمی (نمونه)', 'سلام، برای مشاوره اولیه و ارزیابی مسیر درمان ناباروری قصد مراجعه داریم. آیا نیاز است پیش از اولین ویزیت آزمایش خاصی انجام شود؟')`
      ).run(c2Id);
    }

    db.prepare(
      `INSERT INTO settings (setting_key, setting_value) VALUES ('timezone', 'Asia/Tehran'), ('calendar', 'jalali'), ('hold_minutes', '10')`
    ).run();

    db.prepare(
      `INSERT INTO audit_logs (actor_role, actor_name, action, target_type, target_id, details)
       VALUES ('system', 'مقداردهی اولیه', 'seed_database', 'clinic', ?, 'ایجاد جداول نوبت‌دهی و مشاوره آنلاین مطب دکتر زینب چائی‌پز')`
    ).run(String(doctorId));
  });
}
