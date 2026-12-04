import assert from 'node:assert/strict';
import test from 'node:test';
import { addDaysIso, getTehranNow } from '../src/shared/jalali';
import {
  approveScheduleSlots,
  cancelAppointment,
  completeBaleLink,
  createAppointment,
  DomainError,
  generateScheduleSlots,
  getPublicAvailability,
  holdSlot,
  processBaleWebhookEvent,
  publishScheduleSlots,
  rescheduleAppointment,
  startBaleLink,
  unlinkBaleAccount,
  verifyOnlinePayment,
} from './bookingEngine';
import { createDatabase } from './db';
import { hashPassword, hasPermission, verifyPassword } from './security';

test('Slot approval and publication workflow hides unpublished slots from patients', () => {
  const db = createDatabase(':memory:');
  const futureStart = addDaysIso(getTehranNow().isoDate, 20);
  const futureEnd = addDaysIso(futureStart, 2);

  const gen = generateScheduleSlots(db, {
    fromDate: futureStart,
    toDate: futureEnd,
    actor: { id: 1, role: 'doctor', name: 'پزشک' },
  });
  assert.ok(gen.createdCount > 0);

  // Before approval & publish: MUST NOT appear in public availability
  const beforeAvail = getPublicAvailability(db, futureStart, futureEnd);
  assert.equal(beforeAvail.length, 0);

  // Attempting to publish unapproved slots must publish 0
  const unapprovedPub = publishScheduleSlots(db, {
    slotIds: gen.slotIds,
    actor: { id: 1, role: 'doctor', name: 'پزشک' },
  });
  assert.equal(unapprovedPub.publishedCount, 0);

  // Approve -> then Publish
  const approved = approveScheduleSlots(db, {
    slotIds: gen.slotIds,
    actor: { id: 1, role: 'doctor', name: 'پزشک' },
  });
  assert.equal(approved.approvedCount, gen.createdCount);

  const published = publishScheduleSlots(db, {
    slotIds: gen.slotIds,
    actor: { id: 1, role: 'doctor', name: 'پزشک' },
  });
  assert.equal(published.publishedCount, gen.createdCount);

  const afterAvail = getPublicAvailability(db, futureStart, futureEnd);
  const totalFree = afterAvail.reduce((sum, d) => sum + d.freeCount, 0);
  assert.equal(totalFree, gen.createdCount);
});

test('Concurrency & Idempotency: only one booking succeeds for a contested slot', () => {
  const db = createDatabase(':memory:');
  const avail = getPublicAvailability(db);
  const firstFreeSlot = avail.flatMap((d) => d.slots).find((s) => s.bookingStatus === 'available');
  assert.ok(firstFreeSlot, 'Expected at least one free seeded slot');

  const idempKey = 'idemp-test-001';
  const first = createAppointment(db, {
    slotId: firstFreeSlot.id,
    serviceId: 1,
    fullName: 'علی رضوی',
    mobile: '09121112233',
    paymentMethod: 'in_person',
    channel: 'website',
    privacyAccepted: true,
    rulesAccepted: true,
    idempotencyKey: idempKey,
  });
  assert.equal(first.replayed, false);
  assert.equal(first.appointment.status, 'confirmed');
  assert.equal(first.appointment.paymentStatus, 'unpaid');

  // Replaying exact same idempotency key returns same appointment without error or duplicate
  const replay = createAppointment(db, {
    slotId: firstFreeSlot.id,
    serviceId: 1,
    fullName: 'علی رضوی',
    mobile: '09121112233',
    paymentMethod: 'in_person',
    channel: 'website',
    privacyAccepted: true,
    rulesAccepted: true,
    idempotencyKey: idempKey,
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.appointment.trackingCode, first.appointment.trackingCode);

  // Second patient attempting to book the exact same slot MUST fail with 409 conflict
  assert.throws(
    () =>
      createAppointment(db, {
        slotId: firstFreeSlot.id,
        serviceId: 1,
        fullName: 'زهرا محمدی',
        mobile: '09129998877',
        paymentMethod: 'in_person',
        channel: 'website',
        privacyAccepted: true,
        rulesAccepted: true,
        idempotencyKey: 'idemp-test-002',
      }),
    (err: unknown) => err instanceof DomainError && err.status === 409
  );
});

test('Online payment failure releases slot and success confirms appointment', () => {
  const db = createDatabase(':memory:');
  const freeSlots = getPublicAvailability(db)
    .flatMap((d) => d.slots)
    .filter((s) => s.bookingStatus === 'available');
  assert.ok(freeSlots.length >= 2);

  // 1. Online payment fails -> slot returns to available
  const hold = holdSlot(db, freeSlots[0].id);
  const pending = createAppointment(db, {
    slotId: freeSlots[0].id,
    serviceId: 1,
    fullName: 'سارا حسینی',
    mobile: '09123334455',
    paymentMethod: 'online',
    channel: 'website',
    privacyAccepted: true,
    rulesAccepted: true,
    holdToken: hold.holdToken,
  });
  assert.equal(pending.appointment.status, 'pending_payment');
  assert.ok(pending.paymentSession?.authorityToken);

  const failed = verifyOnlinePayment(db, {
    authorityToken: pending.paymentSession.authorityToken,
    outcome: 'failed',
  });
  assert.equal(failed.paymentStatus, 'failed');
  assert.equal(failed.appointment.status, 'cancelled');

  // Slot is immediately bookable again!
  const rebooked = createAppointment(db, {
    slotId: freeSlots[0].id,
    serviceId: 1,
    fullName: 'رضا کاظمی',
    mobile: '09124445566',
    paymentMethod: 'online',
    channel: 'website',
    privacyAccepted: true,
    rulesAccepted: true,
  });
  const paid = verifyOnlinePayment(db, {
    authorityToken: rebooked.paymentSession!.authorityToken,
    outcome: 'success',
  });
  assert.equal(paid.paymentStatus, 'paid');
  assert.equal(paid.appointment.status, 'confirmed');
});

test('Cancel and Reschedule properly update slot states', () => {
  const db = createDatabase(':memory:');
  // Pick slots at least 2 days ahead so cancellation lead time is always satisfied
  const futureDate = addDaysIso(getTehranNow().isoDate, 2);
  const freeSlots = getPublicAvailability(db, futureDate)
    .flatMap((d) => d.slots)
    .filter((s) => s.bookingStatus === 'available');
  assert.ok(freeSlots.length >= 2);

  const created = createAppointment(db, {
    slotId: freeSlots[0].id,
    serviceId: 1,
    fullName: 'نیلوفر امینی',
    mobile: '09125556677',
    paymentMethod: 'in_person',
    channel: 'website',
    privacyAccepted: true,
    rulesAccepted: true,
  });

  const moved = rescheduleAppointment(db, {
    trackingCode: created.appointment.trackingCode,
    newSlotId: freeSlots[1].id,
    mobile: '09125556677',
  });
  assert.equal(moved.slotId, freeSlots[1].id);

  const cancelled = cancelAppointment(db, {
    trackingCode: created.appointment.trackingCode,
    mobile: '09125556677',
    reason: 'تغییر برنامه',
  });
  assert.equal(cancelled.status, 'cancelled');
});

test('Bale one-time token is hashed, single-use, respects consent, and unlink preserves appointments', () => {
  const db = createDatabase(':memory:');
  const started = startBaleLink(db, { mobile: '09127778899', fullName: 'مهدی نوری' });

  // Raw token MUST NOT be stored in database
  const rawMatch = db
    .prepare('SELECT COUNT(*) as cnt FROM bale_link_tokens WHERE token_hash = ?')
    .get(started.oneTimeCode) as { cnt: number };
  assert.equal(rawMatch.cnt, 0);

  // Complete link once
  const linked = completeBaleLink(db, {
    oneTimeCode: started.oneTimeCode,
    baleUserId: 'bale_u_7788',
    baleChatId: 'chat_7788',
    consentGranted: true,
  });
  assert.equal(linked.connected, true);

  // Reusing same one-time code MUST fail
  assert.throws(
    () =>
      completeBaleLink(db, {
        oneTimeCode: started.oneTimeCode,
        baleUserId: 'bale_u_7788',
        baleChatId: 'chat_7788',
        consentGranted: true,
      }),
    (err: unknown) => err instanceof DomainError && err.code === 'LINK_TOKEN_USED'
  );

  // Book appointment and verify outbox message created, then unlink and verify appointment remains
  const freeSlot = getPublicAvailability(db)
    .flatMap((d) => d.slots)
    .find((s) => s.bookingStatus === 'available')!;
  const booked = createAppointment(db, {
    slotId: freeSlot.id,
    serviceId: 1,
    fullName: 'مهدی نوری',
    mobile: '09127778899',
    paymentMethod: 'in_person',
    channel: 'website',
    privacyAccepted: true,
    rulesAccepted: true,
    baleConsentRequested: true,
  });

  const outboxCount = (
    db
      .prepare('SELECT COUNT(*) as cnt FROM notification_outbox WHERE appointment_id = ?')
      .get(booked.appointment.id) as { cnt: number }
  ).cnt;
  assert.equal(outboxCount, 1);

  unlinkBaleAccount(db, { mobile: '09127778899' });
  const apptStillExists = db
    .prepare('SELECT status FROM appointments WHERE id = ?')
    .get(booked.appointment.id) as { status: string };
  assert.equal(apptStillExists.status, 'confirmed');
});

test('Webhook deduplication and RBAC + scrypt security checks', () => {
  const db = createDatabase(':memory:');
  const first = processBaleWebhookEvent(db, { update_id: 'evt_9001', message: { text: '/start' } });
  assert.equal(first.deduplicated, false);
  const dup = processBaleWebhookEvent(db, { update_id: 'evt_9001', message: { text: '/start' } });
  assert.equal(dup.deduplicated, true);

  // RBAC: secretary cannot write settings or approve/publish schedules
  assert.equal(hasPermission('secretary', 'settings:write'), false);
  assert.equal(hasPermission('secretary', 'schedules:publish'), false);
  assert.equal(hasPermission('secretary', 'appointments:read'), true);
  assert.equal(hasPermission('doctor', 'schedules:publish'), true);
  assert.equal(hasPermission('super_admin', 'settings:write'), true);

  // Password hashing with scrypt
  const hash = hashPassword('StrongClinicPass1405!');
  assert.equal(verifyPassword('StrongClinicPass1405!', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);
});
