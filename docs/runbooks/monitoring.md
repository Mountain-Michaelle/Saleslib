# Pilot monitoring

Open Admin → Overview with a platform operator account and MFA. API performance shows completed requests on the responding API process over the preceding five minutes. Each class keeps at most 4,096 observations. Restarts clear the samples. Dashes indicate no traffic. A request with a 5xx response counts as a server error. Operator refreshes, uptime probes and web assets are excluded. Worker counts are shared across workspaces. No request ID, tenant ID or query value enters the metric samples.

Collect structured logs from every Render service. Filter on api_metrics for API samples and pool connections, and queue for ready jobs and the oldest delay. For fleet percentiles use individual request durations from the same interval. Never average instance percentiles.

Set API_ERROR_ALERT_PERCENT on the API to an approved percentage greater than zero through 100. The error alert requires at least 20 observations in one group. Set QUEUE_ALERT_SECONDS on the worker to the approved positive wait limit in seconds. Configure the log destination to route api_error_rate, database_pool_wait, queue_backlog and dead_job alerts to the assigned responder with deduplication. Absent thresholds leave the corresponding threshold alerts disabled. Emitting a log does not confirm alert delivery.

Before launch, configure external checks for /health and /ready and a missing-log alarm. Exercise the notification path with a disposable deployment. Record receipt and acknowledgement, measure the actual hosting baseline and review thresholds with the on-call owner.
