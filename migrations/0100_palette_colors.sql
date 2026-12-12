-- Search by color: one row per color of each palette, in OKLab, with a coarse grid cell.
-- Filled wherever palettes rows are created (ensurePalettes in src/db.js) via paletteColorRows()
-- in public/palette-search.js. Numbered 0100 so it never collides with the core migrations.
CREATE TABLE IF NOT EXISTS palette_colors (
  palette_id INTEGER NOT NULL REFERENCES palettes(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL,
  l REAL NOT NULL,
  a REAL NOT NULL,
  b REAL NOT NULL,
  cell INTEGER NOT NULL,
  PRIMARY KEY (palette_id, pos)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS palette_colors_cell ON palette_colors (cell, palette_id);
