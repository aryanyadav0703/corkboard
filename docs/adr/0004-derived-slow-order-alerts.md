# Slow-order alerts derived from timestamps, not a background poller

Requirement 10 says an order open too long appears in an alerts area, clearable by staff, and returns if the order stays slow. We store only `alert_acknowledged_at` on the order and compute the alert set on read: an order is alerting when it has been open past the threshold without reaching Ready, and its acknowledgement is older than the reappearance window.

**Rejected**: a background job / cron sweeping orders and inserting alert rows (state to keep consistent, drift between sweep runs, and a free-tier host that sleeps would silently stop alerting).

**Consequences**: alerts are always accurate at read time and reappear naturally; the cost is a computed (not indexed) predicate on the orders table, acceptable at a single restaurant's data volume and revisitable (partial index / materialised view) if it ever isn't.
