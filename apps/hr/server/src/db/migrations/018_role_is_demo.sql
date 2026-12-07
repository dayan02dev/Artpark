-- 018_role_is_demo — mark a role as a DEMO (sample) role.
--
-- A demo role is published like any live role (it shows on the public careers site), but candidates
-- CANNOT apply to it: the apply path rejects it and the candidate UI disables the Apply button and
-- shows a "Demo role" badge. Used to populate the careers page with realistic sample roles for
-- demonstrations without collecting real applications. Nullable + additive (default 0 = a normal role).

ALTER TABLE roles ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
