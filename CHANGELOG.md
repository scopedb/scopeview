# Changelog

All significant changes to ScopeView are documented in this file.

## Unreleased

### Improvements

- Expand automatic `colorStrategy: 'auto'` semantic palette matching to recognize OpenTelemetry, HTTP, and gRPC status/severity fields (`severity_text`, `http.response.status_code`, `rpc.grpc.status_code` numeric and named codes, `INFO1..4`–`FATAL1..4`, `STATUS_CODE_*`, `1xx`–`5xx`), infer semantic palettes on non-standard fields via cohort consensus while falling back to categorical colors when observed values are non-semantic, and preserve explicit `colors` overrides across categorical axes.

## v0.1.1 (2026-10-29)

### New features

- Include snapshot-scoped exact source context (`MetricInspectionContext`, `TraceInspectionContext`, and `ProfileInspectionContext`) in headless `onInspect` and `onSelect` callbacks and Web Component `scope-inspect` and `scope-select` events.

### Improvements

- Reduce exact-reading formatting and narrow-label layout costs while preserving source values and chart geometry.

## v0.1.0 (2026-10-28)

- Initial release of ScopeView.
