-- 016_user_tir_entity.sql — a TIR's project/entity label on their user account (TIR workflow point 5).
--
-- A TIR (hiring_manager) hires for their own project (e.g. "BlueForge", "Natheon"). That entity label
-- belongs to the PERSON, not a single role — so a TIR's every role should inherit it. We store it on
-- the user; createRole copies it onto each role's tir_entity (migration 015), which then brands the
-- candidate emails and the public job card. Nullable + additive: a user with no entity (HR, the demo
-- accounts) simply leaves roles without a label, which falls back to plain "ARTPARK".

ALTER TABLE users ADD COLUMN tir_entity TEXT;  -- project/entity display label for a TIR (nullable)
