-- name: member
-- open: account
SELECT id, name, role FROM account WHERE id = :id AND active;

-- name: set-active
-- open: account
UPDATE account SET active = :active WHERE id = :id;

-- name: set-email
-- open: account
UPDATE account SET email = :email WHERE id = :id;

-- name: all-tokens
-- open: account_token
SELECT digest, ends_at FROM account_token;

-- name: move-token
-- open: account_token
UPDATE account_token SET ends_at = :ends WHERE digest = :digest;

-- name: all-passwords
-- open: account_password
SELECT account_id, next_at FROM account_password;

-- name: move-password
-- open: account_password
UPDATE account_password SET next_at = :next WHERE account_id = :account;

-- name: join
-- open: account
INSERT INTO account (name, email) VALUES (:name, :email) RETURNING id;
