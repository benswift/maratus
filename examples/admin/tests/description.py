# /// script
# requires-python = ">=3.12"
# dependencies = ["openapi-spec-validator==0.9.0", "rfc3339-validator==0.1.4"]
# ///
"""Validate the description of the API, which is read as JSON from standard input.

It has to be valid against the schema of OpenAPI, and the rows in `rows`, by resource, have to be
valid against the schemas in the description.
"""

import json
import sys

from jsonschema import Draft202012Validator
from openapi_spec_validator import OpenAPIV31SpecValidator

given = json.load(sys.stdin)
description = given["description"]
wrong = [
    f"{'/'.join(map(str, error.absolute_path))}: {error.message}"
    for error in OpenAPIV31SpecValidator(description).iter_errors()
]
count = 0
for resource, rows in given["rows"].items():
    validator = Draft202012Validator(
        description["components"]["schemas"][resource],
        format_checker=Draft202012Validator.FORMAT_CHECKER,
    )
    for row in rows:
        count += 1
        wrong += [
            f"{resource} {row.get('id')}: {error.message}"
            for error in validator.iter_errors(row)
        ]
print("\n".join(wrong) or f"{count} rows")
sys.exit(1 if wrong else 0)
