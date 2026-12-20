FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.* ./
RUN go mod download
COPY *.go blocked.txt journal_page.html ./
RUN go test ./... && CGO_ENABLED=0 go build -o /server .
RUN install -d -m 0700 /data
FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /server /server
COPY --from=build --chown=65532:65532 /data /data
USER 65532:65532
ENTRYPOINT ["/server"]
