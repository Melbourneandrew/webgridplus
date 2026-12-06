-- Development and synthetic staging only. No demo login is created.
INSERT INTO game_types(id, type_name, duration_seconds, grid_cell_count, created_at) VALUES
  (1, 'regular', 60, 900, unixepoch()),
  (2, 'blitz', 15, 900, unixepoch())
ON CONFLICT(type_name) DO NOTHING;
