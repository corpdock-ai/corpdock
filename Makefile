.PHONY: dev-server dev-web build-server build-web build-sandbox up down

dev-server:
	cd server && go run ./cmd/corpdock

dev-web:
	cd web && npm run dev

build-server:
	cd server && go build -o bin/corpdock ./cmd/corpdock

build-web:
	cd web && npm install && npm run build

build-sandbox:
	docker build -t corpdock/sandbox:latest ./sandbox

up:
	docker compose up -d --build

down:
	docker compose down
