-- Accounts, palettes, hearts (likes) and bookmarks (saves).
-- Times are Unix seconds. Palettes are identified by their colors: 'ffb6e1-8fd3ff-f8e57a'.

CREATE TABLE users (
  id          INTEGER PRIMARY KEY,
  email       TEXT UNIQUE,            -- null for Google-only accounts without a shared email
  google_sub  TEXT UNIQUE,
  handle      TEXT UNIQUE,            -- public name, [a-z0-9_]{3,24}; null until the person picks one
  created_at  INTEGER NOT NULL,
  banned_at   INTEGER
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,       -- SHA-256 of the cookie value; the raw token is never stored
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE login_codes (
  email       TEXT PRIMARY KEY,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,       -- 10 minutes
  attempts    INTEGER NOT NULL DEFAULT 0,
  window_at   INTEGER NOT NULL,       -- start of the hour in which `sends` codes went out
  sends       INTEGER NOT NULL DEFAULT 1 -- at most 5 code emails per address per hour
);

CREATE TABLE oauth_states (           -- Google sign-in round trips (PKCE verifier), 10 minutes
  state       TEXT PRIMARY KEY,
  verifier    TEXT NOT NULL,
  return_to   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE palettes (
  id            INTEGER PRIMARY KEY,
  colors        TEXT UNIQUE NOT NULL, -- 'ffb6e1-8fd3ff-f8e57a'
  hues          INTEGER NOT NULL,     -- bitmask of color families, for filters
  title         TEXT,                 -- set by whoever publishes it first
  published_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  published_at  INTEGER,              -- null until someone publishes it
  like_count    INTEGER NOT NULL DEFAULT 0,
  trend_score   REAL NOT NULL DEFAULT 0,
  hidden_at     INTEGER               -- set by moderation (3 reports)
);
CREATE INDEX palettes_new   ON palettes(published_at DESC, id DESC) WHERE published_at IS NOT NULL AND hidden_at IS NULL;
CREATE INDEX palettes_top   ON palettes(like_count DESC, id DESC) WHERE published_at IS NOT NULL AND hidden_at IS NULL;
CREATE INDEX palettes_trend ON palettes(trend_score DESC, id DESC) WHERE published_at IS NOT NULL AND hidden_at IS NULL;
CREATE INDEX palettes_maker ON palettes(published_by, published_at DESC) WHERE published_by IS NOT NULL;
CREATE INDEX palettes_trending_rows ON palettes(id) WHERE trend_score > 0;

CREATE TABLE likes (                  -- heart: public, counted in like_count
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  palette_id  INTEGER NOT NULL REFERENCES palettes(id),
  liked_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, palette_id)
) WITHOUT ROWID;
CREATE INDEX likes_recent ON likes(liked_at, palette_id);
CREATE INDEX likes_mine   ON likes(user_id, liked_at DESC);

CREATE TABLE saves (                  -- bookmark: private library, counted nowhere
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  palette_id  INTEGER NOT NULL REFERENCES palettes(id),
  saved_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, palette_id)
) WITHOUT ROWID;
CREATE INDEX saves_library ON saves(user_id, saved_at DESC);

CREATE TABLE reports (
  palette_id  INTEGER NOT NULL REFERENCES palettes(id),
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (palette_id, user_id)
);
