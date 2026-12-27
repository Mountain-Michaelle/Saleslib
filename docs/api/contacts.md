# Stage 2 contacts reference

GET /api/v1/contacts requires a live verified session. Supply an optional UUID cursor from next_cursor and an optional limit of 1 to 200 (default 50). Pages use ascending ID order. Other parameters and client-supplied tenant headers are rejected. Responses include only ID, first and last names, email and lifecycle status. The browser checks the response tenant and shape before caching. The /contacts route uses a separately loaded virtual list with keyboard scrolling and cursor navigation.

| Isolation matrix | Expected result |
| --- | --- |
| Missing, expired or revoked session | 401 |
| Forged tenant or invalid cursor or limit | 400 |
| Owner and admin | All current tenant contacts except soft-deleted rows |
| Manager and read-only | Contacts owned by members of shared active teams |
| Representative | Own contacts |
| Another tenant | No records visible, even with a cursor |

The production-build Chromium test uses 50,000 owned contacts plus visibility controls in a disposable database. It checks pagination, keyboard scrolling, bounded DOM rows, request count, accessibility and team removal. The CRM service uses two SQL statements at page sizes 1 and 200, in addition to the fixed session checks. No writes are exposed. History and consent services still need atomic write tests.

## Deployment and research

Install pg_trgm and btree_gin in public on the target database before migration 0004. The staging bootstrap and restore drill do this. The tenant-first GIN indexes combine UUID equality and trigram search. For providers using another extension schema, check operator class visibility before migrating. The initial currency seed covers the four examples in backend §10.1. Confirm the supported currency list, field lengths, required contact fields and default sort with product research before enabling writes. The frontend §16 proof still requires switching, live events, memory and integrated performance measurements.
