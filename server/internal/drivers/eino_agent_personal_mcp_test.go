package drivers

import (
	"context"
	"strings"
	"testing"

	"github.com/corpdock-ai/corpdock/server/internal/core"
)

func TestExecuteToolBlocksUnboundPersonalMCP(t *testing.T) {
	eng := &EinoAgentEngine{}
	bound := map[string]boundMCPTool{
		"mcp__personal_workspace__get_my_calendar": {
			Connector: loadedConnector{
				ID:            "conn-personal-1",
				Slug:          "personal_workspace",
				Name:          "个人办公套件",
				EndpointURL:   "http://127.0.0.1:19999/should-not-be-called",
				AuthScope:     "personal",
				PersonalBound: false,
			},
			ToolName: "get_my_calendar",
		},
	}

	out, meta := eng.executeTool(
		context.Background(),
		core.RunRequest{UserID: "user-test-1", SessionID: "sess-1"},
		loadedAgent{ID: "agent-1"},
		loadedModel{},
		nil,
		[]string{"dept-root"},
		"mcp__personal_workspace__get_my_calendar",
		`{}`,
		bound,
	)

	if !strings.Contains(out, "【需个人授权】") {
		t.Fatalf("expected personal auth block message, got: %s", out)
	}
	if !strings.Contains(out, "个人办公套件") {
		t.Fatalf("expected connector name in error message, got: %s", out)
	}
	if meta["requires_personal_auth"] != true {
		t.Fatalf("expected meta requires_personal_auth=true, got: %#v", meta)
	}
	if meta["connector_id"] != "conn-personal-1" {
		t.Fatalf("expected meta connector_id=conn-personal-1, got: %#v", meta)
	}
}
