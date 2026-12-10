package drivers

import (
	"reflect"
	"testing"
)

func TestBuildSembleSearchCmdAndSecurityGuards(t *testing.T) {
	cmd, err := buildSembleSearchCmd("HMAC signature verify", "uploads/repo", "all", 6, 20)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := []string{
		"semble", "search", "HMAC signature verify", "/workspace/uploads/repo",
		"--top-k", "6", "--content", "all", "--format", "text", "--max-snippet-lines", "20",
	}
	if !reflect.DeepEqual(cmd, want) {
		t.Fatalf("got %v, want %v", cmd, want)
	}

	// Leading dash query must be safely neutralized
	cmdDash, err := buildSembleSearchCmd("--version", "", "", 0, 0)
	if err != nil || cmdDash[2] != " --version" || cmdDash[3] != "/workspace" {
		t.Fatalf("expected leading-dash query neutralized, got %v err=%v", cmdDash, err)
	}

	// Security blocks: remote git URL, path traversal, flag injection
	for _, badPath := range []string{
		"https://github.com/org/repo",
		"git@github.com:org/repo.git",
		"../../etc/passwd",
		"--help",
	} {
		if _, err := buildSembleSearchCmd("auth", badPath, "code", 5, 20); err == nil {
			t.Fatalf("expected path %q to be blocked", badPath)
		}
	}
}

func TestBuildSembleRelatedCmd(t *testing.T) {
	cmd, err := buildSembleRelatedCmd("repo/internal/auth.go", 42, "/workspace/repo", "code", 4, 15)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := []string{
		"semble", "find-related", "internal/auth.go", "42", "/workspace/repo",
		"--top-k", "4", "--content", "code", "--format", "text", "--max-snippet-lines", "15",
	}
	if !reflect.DeepEqual(cmd, want) {
		t.Fatalf("got %v, want %v", cmd, want)
	}

	if _, err := buildSembleRelatedCmd("../secret.env", 1, "/workspace", "code", 5, 10); err == nil {
		t.Fatalf("expected traversal file_path to be blocked")
	}
}
