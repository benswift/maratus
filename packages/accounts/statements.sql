-- The statements of `maratus/accounts`, on the tables in `migrations`. These tables are part of the
-- database of the application, with the same names.

-- Tokens

-- name: add-token
-- open: account_token
INSERT INTO account_token (digest, kind, account_id, ends_at) VALUES (:digest, :kind, :account, :ends);

-- The account that this token belongs to.
-- name: holder
-- open: account, account_token
SELECT account.id
FROM account_token JOIN account ON account.id = account_token.account_id
WHERE account_token.digest = :digest AND account_token.kind = :kind AND account_token.ends_at > :now AND account.active;

-- Delete a token when it's used, so that it can only be used once. There is a row if it was still
-- valid.
-- name: take-token
-- open: account_token
DELETE FROM account_token WHERE digest = :digest AND kind = :kind AND ends_at > :now RETURNING account_id;

-- name: end-links
-- open: account_token
DELETE FROM account_token WHERE account_id = :account AND kind = 'link';

-- name: end-tokens
-- open: account_token
DELETE FROM account_token WHERE account_id = :account;

-- Delete some of the expired tokens. After a flood of requests, it would take too long to delete all.
-- name: forget-tokens
-- open: account_token
DELETE FROM account_token WHERE digest IN (SELECT digest FROM account_token WHERE ends_at <= :now LIMIT 100);

-- name: count-tries
-- open: account_token
SELECT count(*) FROM account_token WHERE kind = 'try' AND ends_at > :now;

-- Accounts

-- The address has to be in lower case.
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

-- The number of passkeys, passwords, atproto accounts and sessions of all accounts
-- name: count-ways
-- open: account_token, account_passkey, account_password, account_atproto
SELECT (SELECT count(*) FROM account_passkey) + (SELECT count(*) FROM account_password) + (SELECT count(*) FROM account_atproto)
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

-- The address has to be in lower case.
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

-- Nothing is changed if another attempt has been counted since `failures` was read.
-- name: note-failure
-- open: account_password
UPDATE account_password SET failures = failures + 1, next_at = :next WHERE account_id = :account AND failures = :failures;

-- name: forget-failures
-- open: account_password
UPDATE account_password SET failures = 0, next_at = :now WHERE account_id = :account;

-- name: forget-password
-- open: account_password
DELETE FROM account_password WHERE account_id = :account;

-- Keys for the API

-- name: add-key
-- open: account_key
INSERT INTO account_key (account_id, name, digest, added_at) VALUES (:account, :name, :digest, :now);

-- name: keys
-- open: account_key
SELECT id, name, added_at, used_at FROM account_key WHERE account_id = :account ORDER BY id;

-- The account to which a key belongs, if it's active.
-- name: key-with
-- open: account, account_key
SELECT account_key.id, account_key.account_id, account_key.used_at
FROM account_key JOIN account ON account.id = account_key.account_id
WHERE account_key.digest = :digest AND account.active;

-- name: use-key
-- open: account_key
UPDATE account_key SET used_at = :now WHERE id = :id;

-- name: forget-key
-- open: account_key
DELETE FROM account_key WHERE id = :id AND account_id = :account;

-- Atproto accounts

-- name: atproto-accounts
-- open: account_atproto
SELECT did, name, added_at, used_at FROM account_atproto WHERE account_id = :account ORDER BY added_at, did;

-- name: known-atproto
-- open: account, account_atproto
SELECT account_atproto.account_id, account.active
FROM account_atproto JOIN account ON account.id = account_atproto.account_id
WHERE account_atproto.did = :did;

-- name: add-atproto
-- open: account_atproto
INSERT INTO account_atproto (did, account_id, name, added_at) VALUES (:did, :account, :name, :now);

-- name: use-atproto
-- open: account_atproto
UPDATE account_atproto SET name = :name, used_at = :now WHERE did = :did;

-- name: forget-atproto
-- open: account_atproto
DELETE FROM account_atproto WHERE did = :did AND account_id = :account;

-- name: add-attempt
-- open: account_attempt
INSERT INTO account_attempt (digest, step, account_id, details, ends_at) VALUES (:digest, :step, :account, :details, :ends);

-- name: attempt-at
-- open: account_attempt
SELECT step, account_id, details FROM account_attempt WHERE digest = :digest AND ends_at > :now;

-- Nothing is changed if the attempt isn't at the step `was` any more.
-- name: move-attempt
-- open: account_attempt
UPDATE account_attempt SET step = :step, details = :details, ends_at = :ends WHERE digest = :digest AND step = :was;

-- There is a row for the first call, and none for another one at the same time.
-- name: take-attempt
-- open: account_attempt
DELETE FROM account_attempt WHERE digest = :digest RETURNING digest;

-- name: forget-attempts
-- open: account_attempt
DELETE FROM account_attempt WHERE digest IN (SELECT digest FROM account_attempt WHERE ends_at <= :now LIMIT 100);
