-- Weekly and 6-month access periods. Only adds enum values: existing data is untouched.
ALTER TYPE "BillingPeriod" ADD VALUE IF NOT EXISTS 'WEEKLY' BEFORE 'MONTHLY';
ALTER TYPE "BillingPeriod" ADD VALUE IF NOT EXISTS 'HALF_YEARLY' BEFORE 'YEARLY';
