package api

import (
	"bytes"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

func TestBuildWikiLintCSVNeutralizesFormulasAndHandlesCleanReport(t *testing.T) {
	rep := drivers.WikiLintReport{
		SpaceID:     "wiki-1",
		HealthScore: 82,
		Issues: []drivers.WikiLintIssue{
			{
				Severity:  "error",
				Kind:      "broken_link",
				PageTitle: "=HYPERLINK(\"http://evil\")",
				Target:    "缺失制度",
				Message:   "指向不存在的页面",
			},
		},
	}
	csvBytes := buildWikiLintCSV(rep)
	if !bytes.HasPrefix(csvBytes, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("expected UTF-8 BOM prefix on wiki lint CSV")
	}
	s := string(csvBytes)
	if !strings.Contains(s, "'=HYPERLINK") || !strings.Contains(s, "broken_link") {
		t.Fatalf("unexpected wiki lint CSV:\n%s", s)
	}

	cleanBytes := buildWikiLintCSV(drivers.WikiLintReport{SpaceID: "wiki-ok", HealthScore: 100})
	if !strings.Contains(string(cleanBytes), "所有页面链接完整") {
		t.Fatalf("expected clean healthy row when no lint issues")
	}
}
