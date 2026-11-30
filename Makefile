.PHONY: build test verify java-build dependency-check ai-sync ai-build ai-test ai-lint local-up local-down local-config-check local-status
UV ?= uv
PROFILE ?= core
ENV ?= local
MAVEN_BIN ?= ./mvnw
export PROFILE ENV
export MAVEN_USER_HOME := $(CURDIR)/.build/maven
export UV_CACHE_DIR := $(CURDIR)/.build/uv-cache
export UV_PYTHON_INSTALL_DIR := $(CURDIR)/.build/python
export UV_PROJECT_ENVIRONMENT := $(CURDIR)/.build/ai-env
export SOURCE_DATE_EPOCH := 1791072000

java-build:
	$(MAVEN_BIN) -B verify

dependency-check:
	$(MAVEN_BIN) -B dependency:tree -DoutputType=json -DoutputFile=target/dependencies.json
	python3 scripts/java_dependency_lock.py --check

build test: java-build

verify: security-source-check java-build dependency-check command-surface-check

ifeq ($(PROFILE),ai)
build: ai-build
test: ai-test
verify: ai-build ai-test ai-lint
endif

ai-sync:
	$(UV) --directory services/ai sync --locked --python 3.12.12

ai-build: ai-sync
	$(UV) --directory services/ai build --no-build-isolation --python $(UV_PROJECT_ENVIRONMENT)/bin/python --out-dir $(CURDIR)/.build/ai-dist

ai-test: ai-sync
	$(UV_PROJECT_ENVIRONMENT)/bin/python -m pytest services/ai/tests -q

ai-lint: ai-sync
	$(UV_PROJECT_ENVIRONMENT)/bin/ruff check services/ai/src services/ai/tests
	$(UV_PROJECT_ENVIRONMENT)/bin/mypy --config-file services/ai/pyproject.toml services/ai/src

local-up:
	python3 scripts/local/dependencies.py up

local-down:
	python3 scripts/local/dependencies.py down

local-config-check:
	python3 scripts/local/dependencies.py validate

local-status:
	python3 scripts/local/dependencies.py status

.PHONY: migrate run-core run-ai test-identities cold-start command-surface-check
migrate:
	python3 scripts/local/dependencies.py migrate
test-identities:
	ENV=test python3 scripts/local/dependencies.py test-identities
run-core:
	python3 scripts/local/dependencies.py run-core
run-ai:
	PROFILE=ai python3 scripts/local/dependencies.py run-ai
cold-start:
	python3 scripts/local/cold_start.py
command-surface-check:
	python3 -m unittest discover -s tests/contract -v

.PHONY: schema-check database-check
schema-check:
	python3 scripts/database/generate.py --check

database-check: schema-check
	terraform -chdir=infrastructure/terraform/aws/database init -backend=false
	terraform -chdir=infrastructure/terraform/aws/database validate
	terraform -chdir=infrastructure/terraform/aws/database apply -auto-approve
	docker build --file services/commerce/Dockerfile --target migration --tag nigson/migration:local .
	ENV=test python3 scripts/database/verify.py

.PHONY: database-rollback-check
database-rollback-check:
	ENV=test python3 scripts/database/rollback_check.py

.PHONY: platform-check mock-build provider-contract-test
platform-check: ai-sync
	ENV=test python3 scripts/platform/verify.py
mock-build:
	python3 scripts/platform/build_mocks.py
provider-contract-test:
	ENV=test python3 scripts/platform/provider_check.py

.PHONY: provider-live-check
provider-live-check:
	python3 scripts/platform/provider_live_check.py

.PHONY: observability-check observability-infra-check
observability-check: ai-sync
	ENV=test python3 scripts/platform/observability_check.py
observability-infra-check:
	$(MAKE) infra-check

.PHONY: collector-config-check
collector-config-check:
	ENV=test python3 scripts/platform/collector_check.py

.PHONY: identity-sync identity-check identity-policy-check identity-infra-check
identity-sync:
	UV_PROJECT_ENVIRONMENT=$(CURDIR)/.build/identity-env $(UV) --directory scripts/identity sync --locked --python 3.12.12
identity-policy-check: identity-sync
	$(CURDIR)/.build/identity-env/bin/python -m unittest discover -s tests/security -v
identity-check: identity-policy-check
	ENV=test $(CURDIR)/.build/identity-env/bin/python scripts/identity/qualify.py
identity-infra-check:
	$(MAKE) infra-check

.PHONY: security-check security-infra-check
security-check:
	ENV=test python3 scripts/security/verify.py
security-infra-check:
	$(MAKE) infra-check

# Offline fmt/validate/mock-plan tests for every AWS Terraform root (no credentials).
AWS_ROOTS := foundation first-admin services/identity services/commerce services/experience services/integration services/frontend
.PHONY: infra-check
infra-check:
	@for root in $(AWS_ROOTS); do \
	  dir=infrastructure/terraform/aws/$$root; echo "== $$root"; \
	  terraform -chdir=$$dir fmt -check -recursive && \
	  terraform -chdir=$$dir init -backend=false -input=false >/dev/null && \
	  terraform -chdir=$$dir validate && \
	  { [ ! -d $$dir/tests ] || ! ls $$dir/tests/*.tftest.hcl >/dev/null 2>&1 || terraform -chdir=$$dir test; } || exit 1; \
	done
	node infrastructure/terraform/aws/services/frontend/tests/routes.test.cjs
	node infrastructure/terraform/aws/services/frontend/tests/assets.test.cjs

.PHONY: authorization-check
authorization-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/authorization/verify.py

.PHONY: audit-check
audit-check:
	python3 scripts/contracts/authorization.py --check
	./.build/ai-env/bin/python -m pytest tests/contract/test_authorization_contract.py tests/contract/test_party_contract.py -q
	ENV=test python3 scripts/audit/verify.py

.PHONY: party-check
party-check:
	ENV=test python3 scripts/party/verify.py

.PHONY: session-check
session-check:
	ENV=test python3 scripts/session/verify.py

.PHONY: configuration-check catalogue-check
configuration-check:
	ENV=test python3 scripts/configuration/verify.py
catalogue-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/catalogue/verify.py

.PHONY: files-check
files-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/files/verify.py

.PHONY: integration-jobs-check
integration-jobs-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/provider/verify.py

.PHONY: notification-check
notification-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/notification/verify.py

.PHONY: inventory-check
inventory-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/inventory/verify.py

.PHONY: market-check
market-check:
	ENV=test python3 scripts/market/verify.py

.PHONY: pricing-check
pricing-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/pricing/verify.py

.PHONY: nigeria-check
nigeria-check:
	ENV=test python3 scripts/nigeria/verify.py

.PHONY: cart-check
cart-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/cart/verify.py

.PHONY: fulfillment-check
fulfillment-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/fulfillment/verify.py

.PHONY: order-check
order-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/order/verify.py

.PHONY: payment-check
payment-check:
	python3 scripts/contracts/authorization.py --check
	ENV=test python3 scripts/payment/verify.py

.PHONY: paystack-check
paystack-check:
	python3 scripts/contracts/authorization.py --check
	python3 -m unittest discover -s tests/providers/paystack
	ENV=test python3 scripts/platform/provider_check.py
	ENV=test python3 scripts/paystack/verify.py

.PHONY: integration-provider-check
integration-provider-check:
	python3 scripts/contracts/integration.py --check
	ENV=test python3 scripts/integration-provider/verify.py

.PHONY: carrier-check
carrier-check:
	python3 scripts/contracts/authorization.py --check
	python3 scripts/contracts/integration.py --check
	./mvnw -B -pl services/integration -am -Dtest=PandagoAdapterTest,PandagoAutomaticAddressTest,PandagoConfigurationTest,CarrierValuesTest -Dsurefire.failIfNoSpecifiedTests=false test

.PHONY: messaging-check
messaging-check:
	python3 scripts/contracts/authorization.py --check
	python3 scripts/contracts/phone.py --check
	NIGSON_TEST_PHONE=true python3 scripts/messaging/verify.py

.PHONY: local-app-config
local-app-config:
	python3 scripts/local/configure_application.py

.PHONY: ui-install ui-test ui-build ui-dev
ui-install:
	cd frontend && npm ci
ui-test:
	node infrastructure/terraform/aws/services/frontend/tests/routes.test.cjs
	node infrastructure/terraform/aws/services/frontend/tests/assets.test.cjs
	cd frontend && npx vitest run --config vitest.checkout.config.mjs
	cd frontend && npx vitest run --config vitest.cancellation.config.mjs
ui-build:
	cd frontend && npm run build:release -- --output "$(CURDIR)/frontend/.build/release/site"
ui-dev:
	cd frontend && npm start

.PHONY: security-source-check
security-source-check:
	python3 scripts/security/check_source_secrets.py
