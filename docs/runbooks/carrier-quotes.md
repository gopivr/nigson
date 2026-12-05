# PandaGo delivery quotes

Commerce freezes the cart/address/package context and calls private API-182 using workload identity and a signed actor. Integration uses the registered PandaGo outlet and Google geocoding, then stores the acknowledged quote. Provider calls run outside database locks.

Local uses official stage endpoints with TEST credentials; production requires LIVE. Configure `NIGSON_PANDAGO_ENABLED`, the registered key file, client/key/vendor IDs, account fingerprint and unexpired approvals. Google address lookup requires Geocoding API access and billing.

Automatic shipment booking/tracking/cancellation orchestration is unavailable. Unsupported booking requests fail before creating a shipment or job. Existing order records and approved manual fulfillment remain intact.

## Address coverage and map pin

Customers drop a pin on a Google map when they add an address (account page or a new checkout address). The pin coordinates are sent to PandaGo directly, so typed-address geocoding precision no longer decides whether an address can be quoted. The map needs the public `NIGSON_GOOGLE_MAPS_BROWSER_KEY` repository variable (see `docs/DEPLOYMENT.md`); without it the form falls back to typed addresses and server-side geocoding.

Saved addresses show a coverage badge from API-249 (Commerce) → API-248 (Integration): a read-only PandaGo quote from the configured outlet. Results are stored per address version for 24 hours. Logs: `PANDAGO_COVERAGE result=…` / `PANDAGO_COVERAGE_UNAVAILABLE reason=…` in Integration and `CARRIER_COVERAGE_UNAVAILABLE reason=…` in Commerce. No coordinates or address text are logged.
