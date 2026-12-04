-- Add default household language ('ja' | 'en')

ALTER TABLE household_settings ADD COLUMN language TEXT NOT NULL DEFAULT 'ja';
