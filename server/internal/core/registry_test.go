package core

import (
	"context"
	"io"
	"reflect"
	"testing"
)

type stubChannel struct{ name string }

func (s *stubChannel) Name() string                                              { return s.name }
func (s *stubChannel) Start(context.Context) error                               { return nil }
func (s *stubChannel) SendText(context.Context, string, string) error            { return nil }
func (s *stubChannel) SendFile(context.Context, string, string, io.Reader) error { return nil }
func (s *stubChannel) SendApprovalCard(context.Context, string, ApprovalCard) error {
	return nil
}

type stubParser struct{ name string }

func (s *stubParser) Name() string { return s.name }
func (s *stubParser) ParseToMarkdown(context.Context, string, io.Reader) (string, error) {
	return "", nil
}

func TestRegistrySummaryDeterministicAndTypedNilSafe(t *testing.T) {
	reg := NewRegistry()

	// Nil channel registration must be a safe no-op
	reg.RegisterChannel(nil)
	var nilReg *Registry
	nilReg.RegisterChannel(&stubChannel{name: "ignored"})

	// Register channels out of alphabetical order and verify deterministic sorted output
	reg.RegisterChannel(&stubChannel{name: "wecom"})
	reg.RegisterChannel(&stubChannel{name: "feishu"})
	reg.RegisterChannel(&stubChannel{name: "dingtalk"})

	// Assign a real driver and a typed-nil driver (must NOT panic!)
	reg.Parser = &stubParser{name: "weknora-docreader"}
	var typedNilParser *stubParser
	if got := safeName(typedNilParser); got != "unconfigured" {
		t.Fatalf("typed-nil safeName = %q, want unconfigured", got)
	}

	sum := reg.Summary()
	if sum["doc_parser"] != "weknora-docreader" {
		t.Fatalf("doc_parser = %v, want weknora-docreader", sum["doc_parser"])
	}
	if sum["agent_engine"] != "unconfigured" || sum["object_storage"] != "unconfigured" {
		t.Fatalf("expected unconfigured for unset drivers, got %v", sum)
	}
	wantCh := []string{"dingtalk", "feishu", "wecom"}
	gotCh, _ := sum["channels"].([]string)
	if !reflect.DeepEqual(gotCh, wantCh) {
		t.Fatalf("channels = %v, want deterministic sorted %v", gotCh, wantCh)
	}

	// Verify RegisterChannel handles nil Channels map on zero-value Registry
	zeroReg := &Registry{}
	zeroReg.RegisterChannel(&stubChannel{name: "web"})
	if len(zeroReg.Channels) != 1 {
		t.Fatalf("expected zero-value Registry to initialize Channels map")
	}
}
