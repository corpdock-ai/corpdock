FROM golang:1.26-alpine AS builder
WORKDIR /app
ENV GOPROXY=https://goproxy.cn,direct
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /corpdock ./cmd/corpdock

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
COPY --from=builder /corpdock /usr/local/bin/corpdock
EXPOSE 8080
ENTRYPOINT ["corpdock"]
