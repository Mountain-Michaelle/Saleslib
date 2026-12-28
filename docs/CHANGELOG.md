# Changelog

## Unreleased

Schema 14 adds private problem reports. This build accepts schemas 13 and 14. See [deployment and rollback](runbooks/release.md) before migration. The status page, tenant API limits and browser update prompt work independently of reporting.

Moved the Stage 0 health API, gateway and isolation checks into npm workspaces. Existing health URLs and root npm commands are unchanged.
