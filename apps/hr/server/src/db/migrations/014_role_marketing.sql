-- 014_role_marketing.sql — per-channel marketing/syndication state for a role (contract 1.17.0).
--
-- Backs the Marketing screen: for each live role, HR generates platform-tailored post copy and marks
-- it posted on LinkedIn / Naukri / Indeed. One row per (role, channel). `copy` is the saved post text;
-- `posted`/`posted_by`/`posted_at` are the manual "I posted it there" marker (v1 posting is manual —
-- HR pastes into each platform; no external API is called). Author display is resolved on read from
-- users; only the id is stored here.
CREATE TABLE role_marketing_posts (
  role_id    TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  channel    TEXT NOT NULL CHECK (channel IN ('linkedin','naukri','indeed')),
  copy       TEXT NOT NULL DEFAULT '',
  posted     INTEGER NOT NULL DEFAULT 0,
  posted_by  TEXT,                 -- users.id who marked it posted (nullable)
  posted_at  TEXT,                 -- ISO timestamp when marked posted (nullable)
  updated_at TEXT NOT NULL,
  PRIMARY KEY (role_id, channel)
);
