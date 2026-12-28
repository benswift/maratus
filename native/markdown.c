// CommonMark with GitHub's additions, parsed by cmark-gfm. Its tree goes to Cinch as a
// stream: each node has its kind, its line and its own fields, then its children, and a
// zero after the last of them. `cinchweb/markdown` has the same list of kinds.
#include "directives.h"
#include "stream.h"

#include "cmark-gfm-core-extensions.h"
#include "cmark-gfm.h"
#include "node.h"

enum kind {
    END, PARAGRAPH, HEADING, CODE_BLOCK, QUOTE, LIST, ITEM, RULE, HTML_BLOCK, TABLE, ROW, CELL, NOTE, DIRECTIVE,
    TEXT = 20, SOFT_BREAK, HARD_BREAK, CODE, HTML, EMPHASIS, STRONG, LINK, IMAGE, STRUCK, NOTE_MARK
};
enum { TOO_DEEP = -2, NO_MEMORY = -3, DEEPEST = 200 };

static struct stream tree;

static void put_chunk(const cmark_chunk *chunk) { put_text(&tree, chunk->data, (size_t)chunk->len); }

// cmark keeps the number of a note as digits.
static long note_number(const cmark_chunk *digits) {
    long number = 0;
    for (int i = 0; i < digits->len; i++) number = number * 10 + (digits->data[i] - '0');
    return number;
}

// Write a node without its children. Gives whether an end follows them. That's the case for
// the mark of a note too, though it has no children.
static int put_node(cmark_node *node, long before) {
    cmark_node_type type = cmark_node_get_type(node);
    long line = before + cmark_node_get_start_line(node);
#define START(kind) (put_byte(&tree, kind), put_number(&tree, line))
    const struct directive *directive = directive_of(node);
    if (directive) {
        START(DIRECTIVE);
        put_string(&tree, directive->name);
        put_string(&tree, directive->attributes);
        put_byte(&tree, directive->closed);
        put_byte(&tree, directive->labelled);
    } else if (type == CMARK_NODE_PARAGRAPH) START(PARAGRAPH);
    else if (type == CMARK_NODE_HEADING) {
        START(HEADING);
        put_number(&tree, cmark_node_get_heading_level(node));
    } else if (type == CMARK_NODE_CODE_BLOCK) {
        START(CODE_BLOCK);
        put_string(&tree, cmark_node_get_fence_info(node));
        put_string(&tree, cmark_node_get_literal(node));
        return 0;
    } else if (type == CMARK_NODE_BLOCK_QUOTE) START(QUOTE);
    else if (type == CMARK_NODE_LIST) {
        START(LIST);
        put_byte(&tree, cmark_node_get_list_type(node) == CMARK_ORDERED_LIST);
        put_number(&tree, cmark_node_get_list_start(node));
        put_byte(&tree, cmark_node_get_list_tight(node));
    } else if (type == CMARK_NODE_ITEM) {
        START(ITEM);
        int task = !strcmp(cmark_node_get_type_string(node), "tasklist");
        put_byte(&tree, task ? 1 + cmark_gfm_extensions_get_tasklist_item_checked(node) : 0);
    } else if (type == CMARK_NODE_THEMATIC_BREAK) {
        START(RULE);
        return 0;
    } else if (type == CMARK_NODE_HTML_BLOCK) {
        START(HTML_BLOCK);
        put_string(&tree, cmark_node_get_literal(node));
        return 0;
    } else if (type == CMARK_NODE_FOOTNOTE_DEFINITION) {
        START(NOTE);
        put_chunk(&node->as.literal);
        put_number(&tree, node->footnote.def_count);
    } else if (type == CMARK_NODE_TEXT) {
        START(TEXT);
        put_chunk(&node->as.literal);
        return 0;
    } else if (type == CMARK_NODE_SOFTBREAK) {
        START(SOFT_BREAK);
        return 0;
    } else if (type == CMARK_NODE_LINEBREAK) {
        START(HARD_BREAK);
        return 0;
    } else if (type == CMARK_NODE_CODE) {
        START(CODE);
        put_chunk(&node->as.literal);
        return 0;
    } else if (type == CMARK_NODE_HTML_INLINE) {
        START(HTML);
        put_chunk(&node->as.literal);
        return 0;
    } else if (type == CMARK_NODE_EMPH) START(EMPHASIS);
    else if (type == CMARK_NODE_STRONG) START(STRONG);
    else if (type == CMARK_NODE_LINK || type == CMARK_NODE_IMAGE) {
        START(type == CMARK_NODE_LINK ? LINK : IMAGE);
        put_string(&tree, cmark_node_get_url(node));
        put_string(&tree, cmark_node_get_title(node));
    } else if (type == CMARK_NODE_FOOTNOTE_REFERENCE) {
        START(NOTE_MARK);
        put_chunk(&node->parent_footnote_def->as.literal);
        put_number(&tree, note_number(&node->as.literal));
        put_number(&tree, node->footnote.ref_ix);
    } else {
        const char *name = cmark_node_get_type_string(node);
        if (!strcmp(name, "table")) {
            START(TABLE);
            int columns = cmark_gfm_extensions_get_table_columns(node);
            uint8_t *alignments = cmark_gfm_extensions_get_table_alignments(node);
            put_text(&tree, alignments, (size_t)columns);
        } else if (!strcmp(name, "table_header") || !strcmp(name, "table_row")) START(ROW);
        else if (!strcmp(name, "table_cell")) START(CELL);
        else if (!strcmp(name, "strikethrough")) START(STRUCK);
        else START(PARAGRAPH); // no other kind is switched on
    }
#undef START
    return 1;
}

// A quote straight after code, emphasis or a link is an apostrophe, as in `cat`'s. cmark opens
// a quotation there if the paragraph has another quote further on.
static void set_apostrophes(cmark_node *root) {
    cmark_iter *iterator = cmark_iter_new(root);
    for (cmark_event_type event; (event = cmark_iter_next(iterator)) != CMARK_EVENT_DONE;) {
        cmark_node *node = cmark_iter_get_node(iterator);
        if (event != CMARK_EVENT_ENTER || node->type != CMARK_NODE_TEXT || !node->prev) continue;
        cmark_node_type before = node->prev->type;
        if (before != CMARK_NODE_CODE && before != CMARK_NODE_EMPH && before != CMARK_NODE_STRONG && before != CMARK_NODE_LINK) continue;
        static const char open[] = "‘", apostrophe[] = "’";
        const char *text = cmark_node_get_literal(node);
        char *changed = strncmp(text, open, strlen(open)) ? NULL : strdup(text);
        if (!changed) continue;
        memcpy(changed, apostrophe, strlen(apostrophe));
        cmark_node_set_literal(node, changed);
        free(changed);
    }
    cmark_iter_free(iterator);
}

// Parse a text that starts after this many lines of its file, with or without all that isn't
// in CommonMark. Gives the size of the stream, or a negative number.
int64_t cinchweb_markdown_parse(const char *text, int64_t size, int64_t lines_before, int64_t smart, int64_t additions) {
    int options = CMARK_OPT_VALIDATE_UTF8 | (smart ? CMARK_OPT_SMART : 0) | (additions ? CMARK_OPT_FOOTNOTES : 0);
    static const char *extensions[] = {"table", "strikethrough", "autolink", "tasklist"};
    cmark_gfm_core_extensions_ensure_registered();
    free(tree.data);
    tree = (struct stream){0};

    cmark_parser *parser = cmark_parser_new(options);
    if (additions) {
        cmark_parser_attach_syntax_extension(parser, directives());
        for (size_t i = 0; i < sizeof extensions / sizeof *extensions; i++)
            cmark_parser_attach_syntax_extension(parser, cmark_find_syntax_extension(extensions[i]));
    }
    cmark_parser_feed(parser, text, (size_t)size);
    cmark_node *root = cmark_parser_finish(parser);
    if (smart) set_apostrophes(root);
    cmark_consolidate_text_nodes(root);

    int depth = 0, too_deep = 0;
    cmark_iter *iterator = cmark_iter_new(root);
    for (cmark_event_type event; !too_deep && (event = cmark_iter_next(iterator)) != CMARK_EVENT_DONE;) {
        cmark_node *node = cmark_iter_get_node(iterator);
        if (node == root) continue;
        if (event == CMARK_EVENT_EXIT) {
            put_byte(&tree, END);
            depth--;
        } else if (put_node(node, lines_before)) too_deep = ++depth > DEEPEST;
    }
    put_byte(&tree, END);
    cmark_iter_free(iterator);
    cmark_node_free(root);
    cmark_parser_free(parser);
    return too_deep ? TOO_DEEP : tree.failed ? NO_MEMORY : (int64_t)tree.size;
}

int64_t cinchweb_markdown_take(char *to) { return take_stream(&tree, to); }
