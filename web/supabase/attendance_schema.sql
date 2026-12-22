-- Fuel Autopilot: Employee Attendance & Biometric Integration Schema (PostgreSQL / Supabase)
-- Safe additive migration: preserves all existing users, trip_logs, and financial approval tables.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Optional additive user attributes for biometric mapping
ALTER TABLE IF EXISTS public.users
  ADD COLUMN IF NOT EXISTS staff_type TEXT DEFAULT 'field',
  ADD COLUMN IF NOT EXISTS biometric_code TEXT,
  ADD COLUMN IF NOT EXISTS office_location TEXT;

-- 2. Registered Office Biometric Devices
CREATE TABLE IF NOT EXISTS public.biometric_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_code TEXT UNIQUE NOT NULL,
  device_name TEXT NOT NULL,
  office_location TEXT NOT NULL DEFAULT 'Head Office',
  serial_number TEXT,
  protocol TEXT NOT NULL DEFAULT 'universal',
  api_key TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_sync_at TIMESTAMPTZ,
  last_punch_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Raw Biometric Punches
CREATE TABLE IF NOT EXISTS public.biometric_punches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_code TEXT NOT NULL,
  biometric_code TEXT NOT NULL,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  punch_time TIMESTAMPTZ NOT NULL,
  punch_date DATE NOT NULL,
  punch_type TEXT DEFAULT 'auto',
  verify_mode TEXT DEFAULT 'fingerprint',
  source TEXT DEFAULT 'device',
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (device_code, biometric_code, punch_time)
);

-- 4. Attendance Policies & Shift Rules
CREATE TABLE IF NOT EXISTS public.attendance_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_name TEXT NOT NULL DEFAULT 'Standard Office & Field Policy',
  shift_start_time TIME NOT NULL DEFAULT '09:00:00',
  shift_end_time TIME NOT NULL DEFAULT '18:00:00',
  grace_minutes INTEGER NOT NULL DEFAULT 15,
  min_full_day_hours NUMERIC(4,2) NOT NULL DEFAULT 8.00,
  min_half_day_hours NUMERIC(4,2) NOT NULL DEFAULT 4.00,
  overtime_after_hours NUMERIC(4,2) NOT NULL DEFAULT 9.00,
  weekly_off_days INTEGER[] NOT NULL DEFAULT ARRAY[0],
  overnight_shift_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_default BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Employee Shift Schedules
CREATE TABLE IF NOT EXISTS public.employee_shift_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  policy_id UUID REFERENCES public.attendance_policies(id) ON DELETE SET NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  custom_shift_start TIME,
  custom_shift_end TIME,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Daily Calculated Attendance Records (Idempotent per employee + date)
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_key TEXT NOT NULL,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  staff_type TEXT NOT NULL DEFAULT 'field',
  attendance_date DATE NOT NULL,
  check_in_at TIMESTAMPTZ,
  check_out_at TIMESTAMPTZ,
  work_minutes INTEGER NOT NULL DEFAULT 0,
  overtime_minutes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'absent',
  source TEXT NOT NULL DEFAULT 'field_shift',
  trip_ids TEXT[],
  is_corrected BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (employee_key, attendance_date)
);

-- 7. Leave Requests & Balances
CREATE TABLE IF NOT EXISTS public.employee_leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_key TEXT NOT NULL,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  leave_type TEXT NOT NULL DEFAULT 'CL',
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.employee_leave_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_key TEXT NOT NULL,
  year INTEGER NOT NULL,
  casual_balance NUMERIC(4,1) NOT NULL DEFAULT 12.0,
  sick_balance NUMERIC(4,1) NOT NULL DEFAULT 8.0,
  earned_balance NUMERIC(4,1) NOT NULL DEFAULT 15.0,
  UNIQUE (employee_key, year)
);

-- 8. Company Holidays & Weekly Off Rules
CREATE TABLE IF NOT EXISTS public.company_holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  holiday_date DATE UNIQUE NOT NULL,
  holiday_name TEXT NOT NULL,
  is_optional BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.weekly_off_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_name TEXT NOT NULL DEFAULT 'Sunday Off',
  day_of_week INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- 9. Attendance Corrections & Audit Logs
CREATE TABLE IF NOT EXISTS public.attendance_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_key TEXT NOT NULL,
  attendance_date DATE NOT NULL,
  old_check_in TIMESTAMPTZ,
  old_check_out TIMESTAMPTZ,
  new_check_in TIMESTAMPTZ,
  new_check_out TIMESTAMPTZ,
  new_status TEXT NOT NULL,
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  status TEXT NOT NULL DEFAULT 'approved',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.attendance_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security (Supabase best practice; service_role bypasses for Next.js API routes)
ALTER TABLE public.biometric_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.biometric_punches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_shift_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_off_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_audit_logs ENABLE ROW LEVEL SECURITY;
