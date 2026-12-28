// Blocks between `:::name[label]{attributes}` and `:::`, and `::name[label]{attributes}` on a
// line of its own, as an extension for cmark-gfm.
#ifndef CINCHWEB_DIRECTIVES_H
#define CINCHWEB_DIRECTIVES_H
#include "cmark-gfm-extension_api.h"
#include "cmark-gfm.h"

struct directive {
    int colons;
    int closed;   // its end is there
    int labelled; // its first child is a paragraph with the label
    char *name, *attributes;
};

// Attach this one first, because the one for tables keeps the next ones from starting a block
// in the middle of a paragraph.
cmark_syntax_extension *directives(void);

// What a node says, or NULL if it isn't a directive. To cmark it's a quote.
const struct directive *directive_of(cmark_node *node);
#endif
