-- MSP-18 double opt-in: when the last confirmation email was claimed, so resends are throttled.
ALTER TABLE digest_subscribers ADD COLUMN confirm_sent_at TEXT;
