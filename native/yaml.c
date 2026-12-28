// YAML, read by libyaml. The value goes to Cinch as a stream: the kind and the line of each
// part, then what's in it. `cinchweb/yaml` has the same list of kinds. A plain scalar gets
// its type from the core schema of YAML 1.2, so `no` and `2026-12-28` are texts.
#include "stream.h"

#include <yaml.h>

enum kind { END, NOTHING, NO, YES, WHOLE, FRACTION, WORDS, ITEMS, FIELDS, FIELD, WRONG };
enum { DEEPEST = 100, MOST = 1000000 };

static struct stream tree;
static long written;

static int wrong(yaml_mark_t mark, const char *what) {
    free(tree.data);
    tree = (struct stream){0};
    put_byte(&tree, WRONG);
    put_number(&tree, (long)mark.line);
    put_string(&tree, what);
    return 0;
}

static size_t digits(const char *text, const char *allowed) { return strspn(text, allowed); }

static enum kind plain(const char *text) {
    static const char *nothing[] = {"", "~", "null", "Null", "NULL"};
    static const char *yes[] = {"true", "True", "TRUE"}, *no[] = {"false", "False", "FALSE"};
    static const char *odd[] = {".inf", ".Inf", ".INF", ".nan", ".NaN", ".NAN"};
    for (int i = 0; i < 5; i++)
        if (!strcmp(text, nothing[i])) return NOTHING;
    for (int i = 0; i < 3; i++) {
        if (!strcmp(text, yes[i])) return YES;
        if (!strcmp(text, no[i])) return NO;
    }
    const char *at = text + (*text == '-' || *text == '+');
    for (int i = 0; i < 6; i++)
        if (!strcmp(at, odd[i])) return WORDS; // numbers that JSON doesn't have either
    size_t whole = digits(at, "0123456789");
    if (whole && !at[whole]) return WHOLE;
    at += whole;
    size_t part = 0;
    if (*at == '.') {
        part = digits(at + 1, "0123456789");
        at += 1 + part;
    }
    if (!whole && !part) return WORDS;
    if (*at == 'e' || *at == 'E') {
        at += 1 + (at[1] == '-' || at[1] == '+');
        size_t power = digits(at, "0123456789");
        if (!power) return WORDS;
        at += power;
    }
    return *at ? WORDS : FRACTION;
}

static int put_node(yaml_document_t *document, yaml_node_t *node, int depth) {
    if (depth > DEEPEST) return wrong(node->start_mark, "this is nested too deeply");
    if (++written > MOST) return wrong(node->start_mark, "this is too big once its aliases are filled in");
    long line = (long)node->start_mark.line;
    if (node->type == YAML_SCALAR_NODE) {
        const char *text = (const char *)node->data.scalar.value;
        size_t size = node->data.scalar.length;
        int is_plain = node->data.scalar.style == YAML_PLAIN_SCALAR_STYLE && strlen(text) == size &&
                       !strcmp((const char *)node->tag, YAML_STR_TAG);
        enum kind kind = is_plain ? plain(text) : WORDS;
        put_byte(&tree, kind);
        put_number(&tree, line);
        if (kind >= WHOLE) put_text(&tree, text + (kind != WORDS && *text == '+'), size - (kind != WORDS && *text == '+'));
        return 1;
    }
    if (node->type == YAML_SEQUENCE_NODE) {
        put_byte(&tree, ITEMS);
        put_number(&tree, line);
        for (yaml_node_item_t *i = node->data.sequence.items.start; i < node->data.sequence.items.top; i++)
            if (!put_node(document, yaml_document_get_node(document, *i), depth + 1)) return 0;
        put_byte(&tree, END);
        return 1;
    }
    put_byte(&tree, FIELDS);
    put_number(&tree, line);
    yaml_node_pair_t *first = node->data.mapping.pairs.start, *end = node->data.mapping.pairs.top;
    for (yaml_node_pair_t *pair = first; pair < end; pair++) {
        yaml_node_t *key = yaml_document_get_node(document, pair->key);
        if (key->type != YAML_SCALAR_NODE) return wrong(key->start_mark, "the name of a field has to be a text");
        for (yaml_node_pair_t *other = first; other < pair; other++) {
            yaml_node_t *seen = yaml_document_get_node(document, other->key);
            if (seen->data.scalar.length == key->data.scalar.length &&
                !memcmp(seen->data.scalar.value, key->data.scalar.value, key->data.scalar.length))
                return wrong(key->start_mark, "this field is there twice");
        }
        put_byte(&tree, FIELD);
        put_number(&tree, (long)key->start_mark.line);
        put_text(&tree, key->data.scalar.value, key->data.scalar.length);
        if (!put_node(document, yaml_document_get_node(document, pair->value), depth + 1)) return 0;
    }
    put_byte(&tree, END);
    return 1;
}

// Read the one document in a text. Gives the size of the stream, or -1 without memory.
int64_t cinchweb_yaml_parse(const char *text, int64_t size) {
    yaml_parser_t parser;
    yaml_document_t document, next;
    free(tree.data);
    tree = (struct stream){0};
    written = 0;
    if (!yaml_parser_initialize(&parser)) return -1;
    yaml_parser_set_encoding(&parser, YAML_UTF8_ENCODING);
    yaml_parser_set_input_string(&parser, (const unsigned char *)text, (size_t)size);
    int read = yaml_parser_load(&parser, &document);
    if (read) {
        yaml_node_t *root = yaml_document_get_root_node(&document);
        if (!root) {
            put_byte(&tree, NOTHING);
            put_number(&tree, 0);
        } else if (put_node(&document, root, 0)) {
            read = yaml_parser_load(&parser, &next);
            if (read) {
                yaml_node_t *second = yaml_document_get_root_node(&next);
                if (second) wrong(second->start_mark, "there's a second document here");
                yaml_document_delete(&next);
            }
        }
        yaml_document_delete(&document);
    }
    if (!read) {
        yaml_mark_t mark = parser.problem_mark;
        if (parser.error == YAML_READER_ERROR) mark = parser.mark;
        wrong(mark, parser.problem ? parser.problem : "this isn't YAML");
    }
    yaml_parser_delete(&parser);
    return tree.failed ? -1 : (int64_t)tree.size;
}

int64_t cinchweb_yaml_take(char *to) { return take_stream(&tree, to); }
