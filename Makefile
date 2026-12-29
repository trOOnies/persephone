.PHONY: help
default: help

help: ## Display this help screen
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-20s\033[0m %s\n", $$1, $$2}'
install: ## Install dependencies (needs uv: https://docs.astral.sh/uv/)
	uv sync
build: ## Build the library version
	uv build
serve: ## Run the web app on http://127.0.0.1:8002
	uv run python -m persephone.web --reload
seed: ## Fill the local library with demo data
	uv run python -m persephone.seed
covers: ## Save a local copy of every book cover (FORCE=1 to download all again)
	uv run python -m persephone.covers $(if $(FORCE),--force)
import: ## Import from info/
	uv run python -m persephone.importer info
export-data: ## Download your own data to a JSON file (OWNER=name to add yours)
	uv run python -m persephone.userdata export $(if $(OWNER),--owner "$(OWNER)")
import-data: ## Import your own data from a JSON file: make import-data FILE=...
	uv run python -m persephone.userdata import "$(FILE)"
browsers: ## Download the browsers for the browser tests (only needed once)
	uv run python -m playwright install chromium firefox
test: ## Run the test suite
	uv run pytest --cov
lint: ## Apply the linter
	uv run ruff check --fix
format: ## Format the code
	uv run ruff format
check: ## Lint, format check and tests (no changes made)
	uv run ruff check && uv run ruff format --check && uv run pytest
