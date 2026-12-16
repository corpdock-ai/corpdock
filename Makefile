.PHONY: up down restart rebuild ps logs test build-web backup doctor smoke eval-list eval-core eval-xl eval-compare eval-download-pdfs

up:
	docker compose up -d

down:
	docker compose down

restart:
	docker compose restart server web

rebuild:
	docker compose up -d --build server web

ps:
	docker compose ps

logs:
	docker compose logs -f --tail=100 server web

test:
	cd server && test -z "$$(gofmt -l .)" && go vet ./... && go test -race -count=1 ./...
	cd web && npm test

build-web:
	cd web && npm run build && rm -f tsconfig.tsbuildinfo

backup:
	bash scripts/backup.sh

doctor:
	bash scripts/doctor.sh

smoke:
	bash scripts/smoke-e2e.sh

eval-list:
	python3 benchmarks/runner.py --list

eval-core:
	python3 benchmarks/runner.py --suite core --mode retrieval

eval-xl:
	python3 benchmarks/runner.py --suite xl --mode retrieval

eval-compare:
	python3 benchmarks/compare.py --summary

eval-download-pdfs:
	python3 benchmarks/download_complex_pdfs.py
