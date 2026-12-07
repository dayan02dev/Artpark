-- 017_tir_overview.sql — a TIR company's short overview line, for the candidate-facing careers page.
--
-- Each TIR is a company hiring on the ARTPARK platform. The careers card/detail already shows the
-- company NAME (tir_entity, migration 015/016); this adds a one-line company OVERVIEW so a candidate
-- knows WHO they're applying to (e.g. "Natheon — rapid point-of-care CSF-leak diagnostics"). Stored on
-- the user (the company's owner) and copied onto each role on create, exactly like tir_entity.
-- Nullable + additive: a role/user without an overview simply shows none.

ALTER TABLE users ADD COLUMN tir_overview TEXT;  -- a TIR company's one-line overview (nullable)
ALTER TABLE roles ADD COLUMN tir_overview TEXT;  -- copied from the owning TIR on role create (nullable)
