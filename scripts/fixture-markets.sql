INSERT INTO user_balances (user_id, balance)
SELECT id, 1000 FROM users WHERE email = 'admin@bulkbets.com'
ON CONFLICT (user_id) DO UPDATE SET balance = 1000;

-- The isolated fixture needs an open market for ordinary-account placement.
UPDATE shows SET start_time = NOW() + INTERVAL '2 days', end_time = NOW() + INTERVAL '4 days',
  status = 'upcoming' WHERE id = 1;
UPDATE divisions SET start_time = NOW() + INTERVAL '3 days', status = 'scheduled' WHERE show_id = 1;
