// Which tables a statement uses, and about which of them `may_see` decides. It reads the tree
// that PostgreSQL makes of a statement, so it finds what a search in the SQL would miss, such as
// a table after a comma, one in a subquery, or the same table twice.
//
// PostgreSQL writes a tree as `{QUERY :rtable ({RANGETBLENTRY :relid 16384 …}) :jointree {…}}`.

/** An object for each node, with its type in `is`, and a list for each pair of round brackets. */
function parsed(text) {
  const tokens = text.match(/[{}()]|(?:\\[^]|[^\s{}()\\])+/g);
  let at = 0;
  const next = () => {
    const token = tokens[at++];
    if (token === "(") {
      const all = [];
      while (tokens[at] !== ")") all.push(next());
      at++;
      return all;
    }
    if (token !== "{") return token.replace(/\\([^])/g, "$1");
    const node = { is: tokens[at++] };
    let field;
    while (tokens[at] !== "}") {
      if (/^:[a-z]/i.test(tokens[at])) field = tokens[at++].slice(1);
      else node[field] = next();
    }
    at++;
    return node;
  };
  return next();
}

// An empty list is `<>`.
const listOf = (value) => (Array.isArray(value) ? value : []);

/** The conditions that all have to be true, from what stands after WHERE or ON. */
const conditions = (one) =>
  one.is === "BOOLEXPR" && one.boolop === "and" ? one.args.flatMap(conditions) : [one];

// For an inner join, a left, a full and a right one: whether a row of the left side and of the
// right side has to pass the conditions after ON to get into the result
const decides = [
  [true, true],
  [false, true],
  [false, false],
  [true, false],
];

/** The numbers of the tables in a FROM, and of those with a `may_see` that each row has to pass. */
function guarded(node, isMark) {
  if (node.is === "RANGETBLREF") return { tables: [node.rtindex], seen: [] };
  const isJoin = node.is === "JOINEXPR";
  const parts = (isJoin ? [node.larg, node.rarg] : listOf(node.fromlist)).map((part) =>
    guarded(part, isMark),
  );
  const decided = parts.flatMap(({ tables }, side) =>
    !isJoin || decides[node.jointype][side] ? tables : [],
  );
  const about = conditions(node.quals)
    .filter((one) => isMark(one) && one.args[0].varlevelsup === "0")
    .map((one) => one.args[0].varno);
  return {
    tables: parts.flatMap(({ tables }) => tables),
    seen: [
      ...parts.flatMap(({ seen }) => seen),
      ...about.filter((table) => decided.includes(table)),
    ],
  };
}

/** Every use of a table or a view as `{ name, alias, isView, isSeen }`, and in `about` which use
 *  each `may_see` names. `nameOf` has the names of the tables by PostgreSQL's numbers, and
 *  `marks` those of the functions that stand for a `may_see`. */
export function usesIn(tree, nameOf, marks) {
  const uses = [];
  const about = new Map();
  const isMark = (one) => one.is === "FUNCEXPR" && marks.has(one.funcid);
  // `queries` has the tables of the query around a node, and then those of the ones around that.
  const visit = (value, queries) => {
    if (Array.isArray(value)) for (const one of value) visit(one, queries);
    if (!value.is) return;
    let inside = queries;
    if (value.is === "QUERY") {
      // `excluded`, the new row in an ON CONFLICT, is there too, with the kind `c`.
      const tables = listOf(value.rtable).map((entry) =>
        entry.rtekind === "0" && entry.relkind !== "c"
          ? {
              name: nameOf[entry.relid],
              alias: entry.eref.aliasname,
              isView: entry.relkind !== "r",
              isSeen: false,
            }
          : null,
      );
      for (const number of guarded(value.jointree, isMark).seen) {
        if (tables[number - 1]) tables[number - 1].isSeen = true;
      }
      uses.push(...tables.filter(Boolean));
      inside = [tables, ...queries];
    }
    if (isMark(value)) {
      const { varno, varlevelsup } = value.args[0];
      about.set(marks.get(value.funcid), inside[varlevelsup]?.[varno - 1]);
    }
    for (const one of Object.values(value)) visit(one, inside);
  };
  visit(parsed(tree), []);
  return { uses, about };
}
