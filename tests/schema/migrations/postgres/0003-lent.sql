CREATE VIEW lent AS
SELECT book.id, title, author_id, mood, name AS author
FROM book LEFT JOIN author ON author.id = author_id
WHERE is_lent;
