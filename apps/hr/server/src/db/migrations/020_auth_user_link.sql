-- 020_auth_user_link.sql — link portal principals to the shared ARTPARK identity (single login).
--
-- Every portal now signs in against ONE identity: the Supabase Auth project behind the ARTPARK
-- identity API. `auth_user_id` is that identity's stable id (Supabase `auth.users.id`), stamped on the
-- candidate / staff row the first time the person signs in (matched by their verified email). Later
-- sign-ins resolve by this id, so an email changed at the identity provider still lands on the same
-- row. Nullable + additive: a row nobody has signed in to yet stays NULL. The partial UNIQUE indexes
-- allow at most one row per identity in each table without constraining the NULLs.

ALTER TABLE users ADD COLUMN auth_user_id TEXT;
ALTER TABLE candidates ADD COLUMN auth_user_id TEXT;

CREATE UNIQUE INDEX idx_users_auth_user_id ON users (auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_candidates_auth_user_id
  ON candidates (auth_user_id) WHERE auth_user_id IS NOT NULL;
