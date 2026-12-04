-- Migration 001 DOWN: Rollback initial clinic booking schema cleanly

SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS settings;
DROP TABLE IF EXISTS idempotency_keys;
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS appointment_logs;
DROP TABLE IF EXISTS patient_consents;
DROP TABLE IF EXISTS bale_message_logs;
DROP TABLE IF EXISTS notification_outbox;
DROP TABLE IF EXISTS bale_webhook_events;
DROP TABLE IF EXISTS bale_link_tokens;
DROP TABLE IF EXISTS bale_users;
DROP TABLE IF EXISTS blocked_slots;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS appointments;
DROP TABLE IF EXISTS appointment_slots;
DROP TABLE IF EXISTS schedule_publications;
DROP TABLE IF EXISTS schedule_exceptions;
DROP TABLE IF EXISTS working_hours;
DROP TABLE IF EXISTS admin_users;
DROP TABLE IF EXISTS patients;
DROP TABLE IF EXISTS services;
DROP TABLE IF EXISTS doctors;

SET FOREIGN_KEY_CHECKS = 1;
