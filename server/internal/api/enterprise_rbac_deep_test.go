package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestDataSourceDSNValidation(t *testing.T) {
	// Metadata IP always blocked even for super_admin
	if err := validateDataSourceDSN("postgres://u:p@169.254.169.254:5432/db", true); err == nil {
		t.Fatalf("expected cloud metadata DSN blocked for super_admin")
	}
	if err := validateDataSourceDSN("host=100.100.100.200 port=5432 dbname=db", true); err == nil {
		t.Fatalf("expected alibaba metadata keyword DSN blocked")
	}
	// Internal CorpDock postgres blocked for non-super-admin, allowed for super_admin
	if err := validateDataSourceDSN("postgres://corpdock:secret@postgres:5432/corpdock", false); err == nil {
		t.Fatalf("expected internal postgres DSN blocked for dept_admin")
	}
	if err := validateDataSourceDSN("host=corpdock-postgres. port=5432 dbname=corpdock", false); err == nil {
		t.Fatalf("expected trailing-dot internal postgres DSN blocked for dept_admin")
	}
	if err := validateDataSourceDSN("postgres://corpdock:secret@postgres:5432/corpdock", true); err != nil {
		t.Fatalf("expected internal postgres DSN allowed for super_admin, got: %v", err)
	}
	// External enterprise ERP Postgres allowed for dept_admin
	if err := validateDataSourceDSN("postgres://readonly:pass@192.168.10.25:5432/erp_prod", false); err != nil {
		t.Fatalf("expected external LAN ERP DSN allowed for dept_admin, got: %v", err)
	}
}

func TestMaskJSONObjectValuesAndConnectorStatsRBAC(t *testing.T) {
	raw := json.RawMessage(`{"Authorization":"Bearer secret-token-123","X-API-Key":"my-key","empty":""}`)
	masked := string(maskJSONObjectValues(raw))
	if strings.Contains(masked, "secret-token-123") || strings.Contains(masked, "my-key") {
		t.Fatalf("maskJSONObjectValues leaked secret: %s", masked)
	}
	if !strings.Contains(masked, `"********"`) {
		t.Fatalf("expected masked placeholders, got: %s", masked)
	}

	member := RequestPrincipal{UserID: "user-fin1", DepartmentID: "dept-fin", Role: "member"}
	deptAdmin := RequestPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales", Role: "dept_admin"}
	if allowed, req, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/connectors/stats", member); allowed || req != "dept_admin" {
		t.Fatalf("expected member blocked on connectors/stats, got allowed=%v req=%s", allowed, req)
	}
	if allowed, _, _ := EvaluateRouteRBAC(http.MethodGet, "/api/v1/connectors/stats", deptAdmin); !allowed {
		t.Fatalf("expected dept_admin allowed on connectors/stats")
	}
}
