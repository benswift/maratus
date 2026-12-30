-- The statements of `maratus/accounts`, on the tables in `migrations`. An application has these
-- tables in its own database, so they have the same names there.

-- Tokens

-- name: add-token
-- open: account_token
INSERT INTO account_token (digest, kind, account_id, ends_at) VALUES (:digest, :kind, :account, :ends);

-- Whose token this is.
-- name: holder
-- open: account, account_token
SELECT account.id
FROM account_token JOIN account ON account.id = account_token.account_id
WHERE account_token.digest = :digest AND account_token.kind = :kind AND account_token.ends_at > :now AND account.active;

-- A token can be used once, because this removes it. There's a row if it was still good.
-- name: take-token
-- open: account_token
DELETE FROM account_token WHERE digest = :digest AND kind = :kind AND ends_at > :now RETURNING account_id;

-- name: end-links
-- open: account_token
DELETE FROM account_token WHERE account_id = :account AND kind = 'link';

-- name: end-tokens
-- open: account_token
DELETE FROM account_token WHERE account_id = :account;

-- Some of those whose time is over. After a flood of requests, all of them would take too long.
-- name: forget-tokens
-- open: account_token
DELETE FROM account_token WHERE digest IN (SELECT digest FROM account_token WHERE ends_at <= :now LIMIT 100);

-- name: count-tries
-- open: account_token
SELECT count(*) FROM account_token WHERE kind = 'try' AND ends_at > :now;

-- Accounts

-- The address has to be in lower case already.
-- name: account-at
-- row: person
-- open: account
SELECT id, name, email FROM account WHERE lower(email) = :email AND active;

-- name: about-account
-- row: person
-- open: account
SELECT id, name, email FROM account WHERE id = :account AND active;

-- name: first-account
-- open: account
SELECT email FROM account WHERE active ORDER BY id LIMIT 1;

-- How many ways there are to sign in, of anybody
-- name: count-ways
-- open: account_token, account_passkey, account_password
SELECT (SELECT count(*) FROM account_passkey) + (SELECT count(*) FROM account_password)
    + (SELECT count(*) FROM account_token WHERE kind = 'session' AND ends_at > :now) AS ways;

-- Passkeys

-- name: add-passkey
-- open: account_passkey
INSERT INTO account_passkey (id, account_id, user_handle, public_key, signatures, provider, added_at)
VALUES (:id, :account, :user_handle, :public_key, :signatures, :provider, :now);

-- name: passkeys
-- open: account_passkey
SELECT id, user_handle, provider, added_at, used_at FROM account_passkey WHERE account_id = :account ORDER BY added_at, id;

-- name: known-passkey
-- open: account, account_passkey
SELECT account_passkey.account_id, account_passkey.user_handle, account_passkey.public_key, account_passkey.signatures, account.active
FROM account_passkey JOIN account ON account.id = account_passkey.account_id
WHERE account_passkey.id = :id;

-- name: use-passkey
-- open: account_passkey
UPDATE account_passkey SET signatures = :signatures, used_at = :now WHERE id = :id;

-- name: forget-passkey
-- open: account_passkey
DELETE FROM account_passkey WHERE id = :id AND account_id = :account;

-- Passwords

-- The address has to be in lower case already.
-- name: password-at
-- open: account, account_password
SELECT account.id, account_password.hash, account_password.failures, account_password.next_at
FROM account_password JOIN account ON account.id = account_password.account_id
WHERE lower(account.email) = :email AND account.active;

-- name: count-passwords
-- open: account_password
SELECT count(*) FROM account_password WHERE account_id = :account;

-- name: set-password
-- open: account_password
INSERT INTO account_password (account_id, hash) VALUES (:account, :hash)
ON CONFLICT (account_id) DO UPDATE SET hash = excluded.hash, failures = 0, next_at = excluded.next_at;

-- Changes nothing if another try has been counted since `failures` was read.
-- name: note-failure
-- open: account_password
UPDATE account_password SET failures = failures + 1, next_at = :next WHERE account_id = :account AND failures = :failures;

-- name: forget-failures
-- open: account_password
UPDATE account_password SET failures = 0, next_at = :now WHERE account_id = :account;

-- name: forget-password
-- open: account_password
DELETE FROM account_password WHERE account_id = :account;
