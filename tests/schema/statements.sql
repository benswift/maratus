-- Statements for which the types have to be the same on both databases, with each type of result,
-- and a parameter in each possible position.

-- name: plain
-- open: book
SELECT id, author_id, title, state, mood, pages, is_lent, changed_at, shelf FROM book WHERE id = :id;

-- name: every
-- open: author
SELECT * FROM author ORDER BY name, id;

-- name: with-author
-- open: book, author
SELECT author.name AS author, book.*, author.born_on FROM book LEFT JOIN author ON author.id = book.author_id;

-- name: sides
-- open: book, author
SELECT book.id AS book, author.id AS author, author.name, author.born_on
FROM book LEFT JOIN author ON author.id = book.author_id;

-- name: counted
-- open: book
SELECT count(*) FROM book WHERE state = :state;

-- name: groups
-- open: book
SELECT author_id, count(*) AS books, max(changed_at) AS latest, min(id) AS first, max(pages) AS longest
FROM book GROUP BY author_id;

-- name: whole-group
-- open: book
SELECT max(changed_at) AS latest, max(title) AS last, count(pages) AS counted FROM book;

-- name: first-of
-- open: book
SELECT coalesce(mood, 'none') AS mood, coalesce(author_id, 0) AS author, coalesce(pages, author_id) AS either FROM book;

-- name: chosen
-- open: book
SELECT CASE WHEN pages > :limit THEN 'long' ELSE 'short' END AS size,
    CASE WHEN is_lent THEN title END AS lent, CASE WHEN is_lent THEN id ELSE author_id END AS id
FROM book;

-- name: tested
-- open: book
SELECT pages IS NULL AS is_unknown, NOT is_lent AS is_here, pages > 100 AS is_long, state = 'out' AND is_lent AS is_out FROM book;

-- name: sums
-- open: book
SELECT CAST(id + 1 AS BIGINT) AS next, CAST(pages * 2 AS BIGINT) AS double, title || '!' AS loud, lower(title) AS quiet, CAST(length(title) AS BIGINT) AS size FROM book;

-- name: inner
-- open: book, author, label
SELECT author.id, (SELECT count(*) FROM book WHERE book.author_id = author.id) AS books,
    (SELECT title FROM book WHERE book.author_id = author.id ORDER BY id LIMIT 1) AS title,
    EXISTS (SELECT 1 FROM label JOIN book ON book.id = label.book_id WHERE book.author_id = author.id) AS is_labelled
FROM author;

-- name: from-inner
-- open: book
SELECT latest.author_id, latest.changed_at, latest.books
FROM (SELECT author_id, max(changed_at) AS changed_at, count(*) AS books FROM book GROUP BY author_id) AS latest
WHERE latest.books > :books;

-- name: named-first
-- open: book, author
WITH lent AS (SELECT id, author_id, mood FROM book WHERE is_lent = :lent), known AS (SELECT author_id FROM lent WHERE mood = :mood)
SELECT lent.id, author.name FROM lent LEFT JOIN author ON author.id = lent.author_id WHERE lent.author_id IN (SELECT author_id FROM known);

-- name: several
-- open: book, author
SELECT id, title AS name, author_id AS other FROM book WHERE state = :state
UNION ALL
SELECT id, name, NULL FROM author WHERE born_on < :before;

-- name: numbered
-- open: book
SELECT id, row_number() OVER (ORDER BY title) AS place, count(*) OVER (PARTITION BY author_id) AS beside FROM book;

-- name: among
-- open: book
SELECT id FROM book WHERE author_id IN (:one, :other) AND changed_at BETWEEN :from AND :until AND title LIKE :like;

-- name: perhaps
-- open: book
SELECT id FROM book WHERE (author_id = :author OR :author IS NULL) AND pages > coalesce(:pages, 0);

-- name: page
-- open: book
SELECT id FROM book ORDER BY id LIMIT :most OFFSET :skipped;

-- name: add
-- open: book
INSERT INTO book (author_id, title, state, mood, pages, is_lent, changed_at)
VALUES (:author, :title, :state, :mood, :pages, :lent, :now) RETURNING id, mood;

-- name: add-two
-- open: label
INSERT INTO label (book_id, word) VALUES (:book, :one), (:book, :other);

-- name: add-from
-- open: label, book
INSERT INTO label (book_id, word) SELECT id, :word FROM book WHERE author_id = :author;

-- name: add-or-change
-- open: label
INSERT INTO label (book_id, word, weight) VALUES (:book, :word, 1) ON CONFLICT (book_id, word) DO UPDATE SET weight = :weight;

-- name: change
-- open: book
UPDATE book SET author_id = :author, mood = :mood, pages = pages + :more, changed_at = :now, is_lent = NOT is_lent WHERE id = :id AND shelf = :shelf;

-- name: change-from
-- open: book, author
UPDATE book SET shelf = author.name FROM author WHERE author.id = book.author_id AND author.name = :name RETURNING book.id, book.shelf;

-- name: remove
-- open: label
DELETE FROM label WHERE book_id = :book RETURNING *;

-- name: from-view
-- open: lent
SELECT * FROM lent;

-- name: going-up
-- open: book
WITH RECURSIVE up (id, author_id, steps) AS (
    SELECT id, author_id, CAST(0 AS BIGINT) FROM book WHERE id = :id
    UNION ALL
    SELECT book.id, book.author_id, up.steps + 1 FROM book JOIN up ON book.id = up.author_id WHERE up.steps < 10)
SELECT id, author_id, steps FROM up;

-- name: right-side
-- open: book, author
SELECT book.id, book.title, author.id AS author, author.name FROM book RIGHT JOIN author ON author.id = book.author_id;

-- name: both-sides
-- open: book, author
SELECT book.id, author.id AS author FROM book FULL JOIN author ON author.id = book.author_id;

-- name: only-some
-- open: book
SELECT author_id, count(*) FILTER (WHERE is_lent) AS lent, max(changed_at) FILTER (WHERE is_lent) AS latest FROM book GROUP BY author_id HAVING count(*) > :least;

-- name: not-that
-- open: book
SELECT id, nullif(title, :title) AS other, nullif(mood, 'sad') AS mood, coalesce(pages, 0) AS pages FROM book;

-- name: without
-- open: book, author
SELECT author_id FROM book EXCEPT SELECT id FROM author WHERE name = :name;

-- name: at-once
-- open: book
SELECT DISTINCT state FROM book WHERE (author_id, state) = (:author, :state);

-- name: list
SELECT column1 AS one, column2 AS two FROM (VALUES (CAST(1 AS BIGINT), 'a'), (CAST(2 AS BIGINT), NULL)) AS both_of;

-- name: from-other
-- open: book, author
UPDATE book SET title = author.name FROM author WHERE author.id = book.author_id AND book.id = :id;

-- name: add-many
-- open: label, book
INSERT INTO label (book_id, word, weight) SELECT id, :word, :weight FROM book WHERE state = :state ON CONFLICT (book_id, word) DO UPDATE SET weight = excluded.weight + :more RETURNING weight;

-- name: put-together
-- open: book, author
SELECT title || ' by ' || name AS line, 'x' || :end AS other FROM book JOIN author ON author.id = book.author_id;

-- name: crossed
-- open: author
SELECT one.id AS one, other.id AS other FROM author AS one CROSS JOIN author AS other;

-- name: used
-- open: book, author
SELECT id, title FROM book JOIN (SELECT id AS author_id, born_on FROM author) AS its USING (author_id) WHERE its.born_on > :day;

-- name: some-of-each
-- open: book
SELECT min(title) AS title, CAST(sum(pages) AS BIGINT) AS pages, count(DISTINCT author_id) AS authors FROM book;

-- name: some-of-one
-- open: book
SELECT id, max(id) AS same, min(state) AS state FROM book GROUP BY id;

-- Conditions from which it follows that a value can't be NULL, and some from which it doesn't
-- name: known
-- open: book
SELECT author_id, mood FROM book WHERE author_id IS NOT NULL AND mood = :mood;

-- name: joined
-- open: book, author
SELECT book.author_id, born_on FROM book JOIN author ON author.id = book.author_id WHERE born_on > :day;

-- name: grouped
-- open: book
SELECT author_id, max(pages) AS most FROM book WHERE pages IS NOT NULL GROUP BY author_id;

-- name: outer
-- open: book, author
SELECT book.author_id, author.born_on, author.name FROM book LEFT JOIN author ON author.id = book.author_id AND author.born_on > :day;

-- name: outer-right
-- open: book, author
SELECT book.author_id, author.born_on FROM book RIGHT JOIN author ON author.id = book.author_id AND book.mood IS NOT NULL;

-- name: either
-- open: book
SELECT author_id, mood FROM book WHERE author_id = :author OR mood = 'sad';

-- name: changed
-- open: book
UPDATE book SET mood = :mood WHERE mood = 'sad' AND author_id = :author RETURNING mood, author_id;

-- name: from-a-query
-- open: book
SELECT its.author_id, its.pages FROM (SELECT author_id, pages FROM book WHERE pages > 3) AS its WHERE its.author_id IS NOT NULL;

-- name: with-a-query
-- open: book, author
SELECT author_id FROM book WHERE author_id IN (SELECT id FROM author WHERE name = :name);

-- name: at-least-one
-- open: book
SELECT author_id FROM book GROUP BY author_id HAVING author_id IS NOT NULL;

-- name: either-of
-- open: book
SELECT author_id, mood, pages FROM book WHERE author_id IN (:one, :two) AND mood NOT IN ('sad') AND NOT pages > 3;

-- Calculated fields with each type of value

-- name: author.books
-- open: book
SELECT count(*) FROM book WHERE book.author_id = author.id;

-- name: author.newest
-- open: book
SELECT id FROM book WHERE author_id = author.id ORDER BY changed_at DESC, id DESC LIMIT 1;

-- name: author.changed-at
-- open: book
SELECT max(changed_at) FROM book WHERE author_id = author.id;

-- name: author.is-read
-- open: book
SELECT EXISTS (SELECT 1 FROM book WHERE author_id = author.id AND is_lent);

-- name: author.is-adult
SELECT born_on < :today AND :now > :now;

-- name: book.author-name
-- open: author
SELECT name FROM author WHERE author.id = book.author_id;

-- name: book.author-born-on
-- open: author
SELECT author.born_on FROM author WHERE author.id = book.author_id;

-- name: book.usual-mood
SELECT coalesce(mood, 'none');

-- name: book.only-mood
SELECT mood;

-- name: book.twice
SELECT CAST(pages * 2 AS BIGINT);
