-- titles added by hand (anime and manga come straight from AniList)
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,   -- thread key, e.g. album:1440857781
  type TEXT NOT NULL,    -- album | show | vn | game
  meta TEXT NOT NULL     -- JSON: title, subtitle, cover, url, description, details, list
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread TEXT NOT NULL,
  date TEXT NOT NULL,    -- YYYY-MM-DD
  action TEXT NOT NULL,
  episode TEXT
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread TEXT NOT NULL,  -- item id or anilist:<id>, plus :ep:<n> for an episode
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  date TEXT NOT NULL
);
