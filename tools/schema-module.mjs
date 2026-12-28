// The Cinch module that `cinchweb schema` writes, laid out as `cinch fmt` leaves it. schema.mjs
// collects what's in it:
//
// - tables: { name, type, value, comment, columns, rules }. A rule has the name of a constraint
//   and of its column. A column is { name, field, kind, of, nullable, hasDefault, comment,
//   choices }, where `kind` is whole, words, flag, day, moment, id or choice, `of` is what an id
//   or a choice belongs to, and `choices` is { type, value, options }, if it has any
// - statements: { name, comment, readsOnly, paramsType, rowType, takes, gives, pieces }, where
//   each of the values that it takes and gives is { field, kind, of, nullable }
// - migrations: { sqlite, shape, postgres }

const width = 100;

/** The first lines of the module. They also tell it from one that's written by hand. */
const heading = `-- The tables and statements of both databases, with their types. \`cinchweb schema\` writes this
-- file, so change the migrations or statements.sql and run it again.`;

/** What the module imports. If a table or a statement has one of these names, the module uses
 *  the other one through the alias. */
const library = [
  ["data/time/date", "date", "Date"],
  ["data/time/timestamp", "timestamp", "Timestamp"],
  ["cinchweb/data", "db", "Days Flags Moments Say Texts Wholes"],
  [
    "cinchweb/data/table",
    "table",
    "Choice Command Field Id Lookup Migrations Step Table cell-at field joined one-of put with-default",
  ],
].map(([from, alias, names]) => ({ from, alias, names: names.split(" ") }));

/** For each kind of value its type, what converts it, and how the database keeps it. */
const kinds = {
  whole: ["I64", "whole", "Wholes"],
  words: ["String", "text", "Texts"],
  flag: ["Bool", "flag", "Flags"],
  day: ["Date", "day", "Days"],
  moment: ["Timestamp", "moment", "Moments"],
  id: ["Id", "id", "Wholes"],
  choice: ["Choice", "choice", "Texts"],
};

/** The text of the module, and the names that it has twice. */
export function moduleOf(facts) {
  const names = [...written(facts, []).matchAll(/^(?:data (\w+)|([a-z][\w-]*):)/gm)].map(
    ([, type, value]) => type ?? value,
  );
  return {
    text: written(facts, names),
    twice: names.filter((name, at) => names.indexOf(name) !== at),
  };
}

function written({ tables, statements, migrations }, own) {
  const used = new Set(["table/id"]);
  const the = (name) => {
    const from = library.find(({ names }) => names.includes(name));
    const said = from && own.includes(name) ? `${from.alias}/${name}` : name;
    used.add(said);
    return said;
  };

  const typeOf = ({ kind, of, nullable }) => {
    const type = [the(kinds[kind][0]), of].filter(Boolean).join(" ");
    return nullable ? `Option ${bracketed(type)}` : type;
  };
  const held = ({ kind, nullable }) =>
    nullable ? `(table/optional table/${kinds[kind][1]})` : `table/${kinds[kind][1]}`;

  const table = ({ name, type, value, comment, columns, rules }) => [
    [...documented(comment), `data ${type}`],
    record(
      `${pascal(value)}Fields`,
      columns.map((one) => ({ ...one, type: `${the("Field")} ${type} ${bracketed(typeOf(one))}` })),
    ),
    [
      `${value}: ${pascal(value)}Fields`,
      ...fields(
        `${value} = ${pascal(value)}Fields`,
        2,
        columns.map((one) =>
          [
            `${one.field} = ${the("field")} ${string(name)} ${string(one.name)} ${held(one)}`,
            one.hasDefault && the("with-default"),
            one.choices &&
              `${the("one-of")} [${one.choices.options.map(({ label }) => string(label)).join(", ")}]`,
          ]
            .filter(Boolean)
            .join(" |> "),
        ),
      ),
    ],
    [
      `${value}-table: ${the("Table")} ${type}`,
      `${value}-table = ${the("Table")}`,
      `  { name = ${string(name)}`,
      ...filled(
        "  , columns =",
        columns.map((one) => `${value}.${one.field}.column`),
      ),
      ...filled(
        "  , rules =",
        rules.map((rule) => `(${rule.map(string).join(", ")})`),
      ),
      "  }",
    ],
    ...columns
      .filter((one) => one.choices)
      .flatMap((one) => choices(`${name}.${one.name}`, one.choices)),
  ];

  const choices = (column, { type, value, options }) => [
    [`-- | What \`${column}\` can be.`, `data ${type}`],
    record(
      `${type}Options`,
      options.map(({ field }) => ({ field, type: `${the("Choice")} ${type}` })),
    ),
    [
      `${value}: ${type}Options`,
      ...fields(
        `${value} = ${type}Options`,
        2,
        options.map(({ field, label }) => `${field} = ${the("Choice")} ${string(label)}`),
      ),
    ],
  ];

  const statement = (one) => {
    const [type, returns, sql, read] = one.readsOnly
      ? [the("Lookup"), "kinds", "sql", "read"]
      : [the("Command"), "returns", "does", "gives"];
    const cells = one.gives.map((given, at) => `${the("cell-at")} ${held(given)} ${at} row`);
    const slots = (values) => values.map((value) => ({ field: value.field, type: typeOf(value) }));
    // Statements that give the same columns can share the type of their rows.
    const isFirst = statements.find((other) => other.rowType === one.rowType) === one;
    return [
      ...(one.paramsType ? [record(one.paramsType, slots(one.takes))] : []),
      ...(one.rowType && isFirst ? [record(one.rowType, slots(one.gives))] : []),
      [
        ...documented(one.comment),
        `${one.name}: ${type} ${[one.paramsType || one.takes.map(typeOf)[0], one.rowType || one.gives.map(typeOf)[0]].map((of) => bracketed(of ?? "Unit")).join(" ")}`,
        `${one.name} = ${type}`,
        `  { ${returns} = [${one.gives.map(({ kind }) => the(kinds[kind][2])).join(", ")}]`,
        ...query(`  , ${sql} =`, one),
        ...(one.rowType
          ? fields(
              `  , ${read} = \\row -> ${one.rowType}`,
              6,
              one.gives.map(({ field }, at) => `${field} = ${cells[at]}`),
            )
          : [`  , ${read} = ${cells.length ? `\\row -> ${cells[0]}` : "\\_ -> ()"}`]),
        "  }",
      ],
    ];
  };

  /** The function that makes the SQL, with a line for each line of the statement. */
  const query = (start, { pieces, takes, paramsType }) => {
    const lines = [[]];
    for (const { part, text, alias, at } of pieces) {
      if (part === "given")
        lines
          .at(-1)
          .push(`${the("put")} ${held(takes[at])} given${paramsType ? `.${takes[at].field}` : ""}`);
      else if (part === "seen") lines.at(-1).push(`sees ${string(text)} ${string(alias)}`);
      else
        for (const line of text.split(/(?=\n)/)) {
          if (line.startsWith("\n")) lines.push([]);
          lines.at(-1).push(`[${the("Say")} ${string(line)}]`);
        }
    }
    const given = [
      pieces.some(({ part }) => part === "seen") ? "sees" : "_",
      pieces.some(({ part }) => part === "given") ? "given" : "_",
    ];
    return listed(
      `${start} \\${given.join(" ")} -> ${the("joined")}`,
      lines.flatMap((line) => wrapped(line)),
    );
  };

  const steps = (all) =>
    all.map(
      ({ name, checksum = "", fingerprint = "", sql }, at) =>
        `${the("Step")} { number = ${at + 1}, name = ${string(name)}, checksum = ${string(checksum)}, fingerprint = ${string(fingerprint)}, sql = ${verbatim(sql, "SQL", 8, " }")}`,
    );

  const body = [
    ["-- Tables"],
    ...tables.flatMap(table),
    ...(statements.length ? [["-- Statements"], ...statements.flatMap(statement)] : []),
    ["-- Migrations"],
    [
      `migrations: ${the("Migrations")}`,
      `migrations = ${the("Migrations")}`,
      ...listed("  { sqlite =", steps(migrations.sqlite)),
      `  , shape = ${verbatim(`${migrations.shape.replaceAll('"],["', '"],\n["')}\n`, "JSON", 6)}`,
      ...listed("  , postgres =", steps(migrations.postgres)),
      "  }",
    ],
  ];
  const imports = library.map(({ from, alias, names }) => {
    const plain = names.filter((name) => used.has(name));
    const short = `import ${from} (${plain.join(", ")})`;
    return [
      plain.length &&
        (short.length > width
          ? `import ${from} (\n  ${wrapped(plain, width - 3).join(",\n  ")}\n)`
          : short),
      [...used].some((name) => name.startsWith(`${alias}/`)) && `import ${from} as ${alias}`,
    ].filter(Boolean);
  });
  const [ofCinch, ofCinchWeb] = [imports.slice(0, 2).flat(), imports.slice(2).flat()];
  const blocks = [
    [heading, ...(ofCinch.length ? ofCinch : ofCinchWeb)],
    ofCinch.length ? ofCinchWeb : [],
    ...body,
  ];
  return `${blocks
    .filter((block) => block.length)
    .map((block) => block.join("\n"))
    .join("\n\n")}\n`;
}

// Layout

const bracketed = (type) => (type.includes(" ") ? `(${type})` : type);

export const pascal = (name) =>
  name
    .split(/[_-]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

const documented = (lines = []) =>
  lines.map((line, at) => `${at ? "--" : "-- |"} ${line}`.trimEnd());

const record = (name, all) => [
  `data ${name} = {`,
  ...all.flatMap(({ field, type, comment }) =>
    [...documented(comment), `${field}: ${type},`].map((line) => `  ${line}`),
  ),
  "}",
];

const fields = (start, indent, all) => {
  const space = " ".repeat(indent);
  return [start, ...all.map((one, at) => `${space}${at ? "," : "{"} ${one}`), `${space}}`];
};

/** A list on one line if there's room, and otherwise with a line for each part. */
const listed = (start, all) => {
  const short = `${start} [${all.join(", ")}]`;
  if (short.length <= width && !short.includes("\n")) return [short];
  if (all.length === 1 && !short.includes("\n")) return [start, `      [${all[0]}]`];
  return [start, ...all.map((one, at) => `      ${at ? ", " : "["}${one}`), "      ]"];
};

/** As many parts on each line as there's room for. */
const wrapped = (parts, room = width - 8) =>
  parts.reduce((lines, one) => {
    const longer = lines.length ? `${lines.at(-1)}, ${one}` : "";
    return longer && longer.length <= room ? [...lines.slice(0, -1), longer] : [...lines, one];
  }, []);

const filled = (start, all) => listed(start, wrapped(all));

const escapes = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t" };

const string = (text) =>
  `"${text.replace(/["\\]|\p{Cc}/gu, (letter) => escapes[letter] ?? `\\u{${letter.codePointAt(0).toString(16)}}`)}"`;

/** The lines of a text as they are. It has escapes instead if that would change it, because the
 *  compiler takes away what all of them are indented by, and an editor may take away spaces at
 *  the end of a line. */
const verbatim = (text, word, indent, end = "") => {
  const lines = text.split("\n").slice(0, -1);
  const isSame =
    text.endsWith("\n") &&
    lines.some((line) => /^\S/.test(line)) &&
    !/[^\S\n]$/m.test(text) &&
    !/[^\P{Cc}\n\t]/u.test(text);
  if (!isSame) return string(text) + end;
  const space = " ".repeat(indent);
  let last = word;
  while (lines.some((line) => line.trim() === last)) last += "X";
  return [`<<~'${last}'${end}`, ...lines.map((line) => line && space + line), space + last].join(
    "\n",
  );
};
