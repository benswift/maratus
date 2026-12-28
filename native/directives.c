// The syntax is that of remark-directive. A line of colons ends the outermost directive that
// has no more colons than it, so a directive around others needs more than they have.
#include "directives.h"

#include <ctype.h>
#include <stdlib.h>
#include <string.h>

#include "node.h"

static cmark_syntax_extension *extension;

const struct directive *directive_of(cmark_node *node) {
    return extension && node->extension == extension ? cmark_node_get_user_data(node) : NULL;
}

static void drop(cmark_mem *memory, void *data) {
    (void)memory;
    struct directive *old = data;
    free(old->name);
    free(old->attributes);
    free(old);
}

// The line ends with a line break and a zero, so these stop there.
static int colons_at(const char *line, int at) { return (int)strspn(line + at, ":"); }

static int is_end(const char *line, int at) {
    at += (int)strspn(line + at, " \t");
    return line[at] == '\n' || line[at] == '\r' || !line[at];
}

static int is_joint(char c) { return c == '-' || c == '_'; }
static int in_name(char c) { return isalnum((unsigned char)c) || (unsigned char)c >= 128 || is_joint(c); }

// Where the label that starts here ends, or 0.
static int label_end(const char *line, int at) {
    for (int depth = 0; !strchr("\r\n", line[at]); at++) {
        if (line[at] == '\\' && ispunct((unsigned char)line[at + 1])) at++;
        else if (line[at] == '[') depth++;
        else if (line[at] == ']' && --depth == 0) return at + 1;
    }
    return 0;
}

static int attributes_end(const char *line, int at) {
    char quote = 0;
    for (; !strchr("\r\n", line[at]); at++) {
        if (quote) quote = line[at] == quote ? 0 : quote;
        else if (line[at] == '"' || line[at] == '\'') quote = line[at];
        else if (line[at] == '}') return at + 1;
    }
    return 0;
}

static cmark_node *open_directive(cmark_syntax_extension *self, int indented, cmark_parser *parser,
                                  cmark_node *parent, unsigned char *input, int size) {
    (void)size;
    const char *line = (const char *)input;
    int start = cmark_parser_get_first_nonspace(parser), colons = colons_at(line, start);
    if (indented || colons < 2) return NULL;

    int name = start + colons, name_end = name;
    while (in_name(line[name_end])) name_end++;
    if (name_end == name || is_joint(line[name]) || is_joint(line[name_end - 1])) return NULL;
    int label = name_end, given = line[label] == '[' ? label_end(line, label) : label;
    if (!given) return NULL;
    int end = line[given] == '{' ? attributes_end(line, given) : given;
    if (!end || !is_end(line, end)) return NULL;

    struct directive *made = calloc(1, sizeof *made);
    if (!made) return NULL;
    *made = (struct directive){.colons = colons, .closed = colons == 2, .labelled = given > label};
    made->name = strndup(line + name, (size_t)(name_end - name));
    made->attributes = strndup(line + given, (size_t)(end - given));

    // As in a quote, a line with only a mark isn't blank, so it doesn't make a list loose.
    cmark_node *node = cmark_parser_add_child(parser, parent, CMARK_NODE_BLOCK_QUOTE, cmark_parser_get_column(parser) + 1);
    cmark_node_set_syntax_extension(node, self);
    cmark_node_set_user_data(node, made);
    cmark_node_set_user_data_free_func(node, drop);
    if (made->labelled) {
        cmark_node *paragraph = cmark_node_new_with_mem(CMARK_NODE_PARAGRAPH, cmark_node_mem(node));
        paragraph->start_line = paragraph->end_line = cmark_parser_get_line_number(parser);
        cmark_strbuf_put(&paragraph->content, input + label + 1, given - label - 2);
        cmark_node_append_child(node, paragraph);
    }
    cmark_parser_advance_offset(parser, line, end - cmark_parser_get_offset(parser), 0);
    return node;
}

// Whether the next line belongs to a directive that's still open.
static int goes_on(cmark_syntax_extension *self, cmark_parser *parser, unsigned char *input, int size,
                   cmark_node *node) {
    (void)self, (void)size;
    const char *line = (const char *)input;
    struct directive *open = cmark_node_get_user_data(node);
    if (open->closed) return 0;
    int start = cmark_parser_get_first_nonspace(parser), colons = colons_at(line, start);
    if (cmark_parser_get_indent(parser) < 4 && colons >= open->colons && is_end(line, start + colons)) {
        open->closed = 1;
        cmark_parser_advance_offset(parser, line, start + colons - cmark_parser_get_offset(parser), 0);
    }
    return 1;
}

static int can_contain(cmark_syntax_extension *self, cmark_node *node, cmark_node_type child) {
    (void)self, (void)node;
    return CMARK_NODE_TYPE_BLOCK_P(child) && child != CMARK_NODE_ITEM;
}

static const char *type_name(cmark_syntax_extension *self, cmark_node *node) {
    (void)self, (void)node;
    return "directive";
}

cmark_syntax_extension *directives(void) {
    if (!extension) {
        extension = cmark_syntax_extension_new("directive");
        cmark_syntax_extension_set_open_block_func(extension, open_directive);
        cmark_syntax_extension_set_match_block_func(extension, goes_on);
        cmark_syntax_extension_set_can_contain_func(extension, can_contain);
        cmark_syntax_extension_set_get_type_string_func(extension, type_name);
    }
    return extension;
}
