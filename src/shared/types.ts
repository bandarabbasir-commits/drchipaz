export type AdminRole = 'super_admin' | 'doctor' | 'secretary';

export type SlotApprovalStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected';
export type SlotPublishStatus = 'unpublished' | 'published';
export type SlotBookingStatus = 'available' | 'held' | 'booked' | 'blocked';

export type AppointmentStatus =
  | 'pending_payment'
  | 'confirmed'
  | 'cancelled'
  | 'rescheduled'
  | 'completed'
  | 'no_show';

export type PaymentMethod = 'in_person' | 'online';
export type PaymentStatus = 'unpaid' | 'pending' | 'paid' | 'failed' | 'refunded';

export type BookingChannel = 'website' | 'bale_miniapp' | 'admin';

export type ConsultationStatus =
  | 'submitted'
  | 'under_review'
  | 'needs_info'
  | 'answered'
  | 'closed';

export interface ClinicService {
  id: number;
  doctorId: number;
  title: string;
  description: string;
  durationMinutes: number;
  feeToman: number;
  isActive: boolean;
}

export interface DoctorProfile {
  id: number;
  fullName: string;
  specialty: string;
  medicalCouncilCode: string;
  isSampleProfile: boolean;
  bio: string;
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  visitInstructions: string;
  cancellationHoursLimit: number;
  onlinePaymentEnabled: boolean;
  inPersonPaymentEnabled: boolean;
  baleBotUsername: string;
  baleLiveConfigured: boolean;
  paymentLiveConfigured: boolean;
  instagramHandle: string;
  slogan: string;
  services: ClinicService[];
}

export interface PublicSlot {
  id: number;
  slotDate: string; // YYYY-MM-DD (Gregorian canonical)
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  durationMinutes: number;
  bookingStatus: SlotBookingStatus;
}

export interface AvailabilityDay {
  date: string; // YYYY-MM-DD
  freeCount: number;
  totalPublished: number;
  slots: PublicSlot[];
}

export interface AdminSlot extends PublicSlot {
  approvalStatus: SlotApprovalStatus;
  publishStatus: SlotPublishStatus;
  blockReason: string | null;
  appointmentCode: string | null;
  patientName: string | null;
}

export interface AppointmentRecord {
  id: number;
  trackingCode: string;
  doctorName: string;
  doctorSpecialty: string;
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  visitInstructions: string;
  serviceId: number;
  serviceTitle: string;
  feeToman: number;
  slotId: number;
  slotDate: string;
  startTime: string;
  endTime: string;
  patientId: number;
  patientName: string;
  patientMobile: string;
  patientNotes: string | null;
  status: AppointmentStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentRef: string | null;
  channel: BookingChannel;
  baleConnected: boolean;
  baleConsentGranted: boolean;
  cancelReason: string | null;
  createdAt: string;
  canCancel: boolean;
  canReschedule: boolean;
}

export interface ConsultationAttachment {
  id: number;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ConsultationMessage {
  id: number;
  senderRole: 'patient' | 'doctor' | 'secretary';
  senderName: string;
  body: string;
  createdAt: string;
}

export interface ConsultationRecord {
  id: number;
  trackingCode: string;
  patientId: number;
  patientName: string;
  patientMobile: string;
  topic: string;
  description: string;
  status: ConsultationStatus;
  doctorReply: string | null;
  repliedAt: string | null;
  baleConnected: boolean;
  baleConsentGranted: boolean;
  attachments: ConsultationAttachment[];
  messages: ConsultationMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkingHourRule {
  id: number;
  dayOfWeek: number; // 0=Saturday .. 6=Friday
  isActive: boolean;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  breakStart: string | null;
  breakEnd: string | null;
}

export interface ScheduleException {
  id: number;
  exceptionDate: string;
  isClosed: boolean;
  customStartTime: string | null;
  customEndTime: string | null;
  reason: string;
}

export interface AdminDashboardStats {
  todayAppointments: number;
  upcomingAppointments: number;
  freePublishedSlots: number;
  pendingApprovalSlots: number;
  cancelledAppointments: number;
  baleQueuedMessages: number;
  baleFailedMessages: number;
  baleConnectedPatients: number;
  baleUnconnectedPatients: number;
  pendingConsultations: number;
}

export interface AdminUserSummary {
  id: number;
  username: string;
  fullName: string;
  role: AdminRole;
  permissions: string[];
}

export interface PatientDirectoryItem {
  id: number;
  fullName: string;
  mobile: string;
  baleConnected: boolean;
  baleConsentGranted: boolean;
  baleChatMasked: string | null;
  upcomingCount: number;
  pastCount: number;
  createdAt: string;
}

export interface BaleMessageItem {
  id: number;
  trackingRef: string;
  patientName: string;
  messageType: string;
  bodyPreview: string;
  status: 'queued' | 'sent' | 'failed' | 'skipped_no_consent' | 'sandbox_sent';
  attempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogItem {
  id: number;
  actorRole: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}
