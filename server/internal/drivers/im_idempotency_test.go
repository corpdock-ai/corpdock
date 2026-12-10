package drivers

import (
	"fmt"
	"testing"
	"time"
)

func TestIMEventDeduplicationAndTTL(t *testing.T) {
	m := NewIMManager()
	m.dedupTTL = 40 * time.Millisecond

	// First delivery -> not duplicate
	if m.CheckAndMarkEvent("feishu", "om_msg_1001") {
		t.Fatalf("first event should not be marked duplicate")
	}
	// Immediate retry (Feishu 3s timeout retry) -> duplicate!
	if !m.CheckAndMarkEvent("feishu", "om_msg_1001") {
		t.Fatalf("second identical event within TTL must be marked duplicate")
	}
	// Different platform with same ID -> not duplicate
	if m.CheckAndMarkEvent("dingtalk", "om_msg_1001") {
		t.Fatalf("different platform should not collide")
	}
	// Empty event ID -> never dropped
	if m.CheckAndMarkEvent("feishu", "") {
		t.Fatalf("empty event ID should not be deduplicated")
	}

	snap := m.Snapshot("feishu")
	if snap.DedupDropped != 1 {
		t.Fatalf("expected DedupDropped=1, got %d", snap.DedupDropped)
	}

	// After TTL expires, same ID is accepted again
	time.Sleep(55 * time.Millisecond)
	if m.CheckAndMarkEvent("feishu", "om_msg_1001") {
		t.Fatalf("event after TTL expiry should be accepted")
	}
}

func TestIMDeterministicSessionAndRotate(t *testing.T) {
	m := NewIMManager()
	s1 := m.ResolveChatSessionID("feishu", "oc_chat_1", "user-admin")
	s2 := m.ResolveChatSessionID("feishu", "oc_chat_1", "user-admin")
	if s1 != s2 {
		t.Fatalf("expected deterministic session ID, got %s vs %s", s1, s2)
	}
	sOther := m.ResolveChatSessionID("feishu", "oc_chat_2", "user-admin")
	if s1 == sOther {
		t.Fatalf("different chats must map to different sessions")
	}
	sRot := m.RotateChatSession("feishu", "oc_chat_1", "user-admin")
	if sRot == s1 || sRot != s1+"-e1" {
		t.Fatalf("expected rotated session %s-e1, got %s", s1, sRot)
	}
	if m.ResolveChatSessionID("feishu", "oc_chat_1", "user-admin") != sRot {
		t.Fatalf("subsequent calls must stay on rotated epoch %s", sRot)
	}
}

func TestVerifyTimestampSkewAndResetCommands(t *testing.T) {
	nowSec := fmt.Sprintf("%d", time.Now().Unix())
	nowMs := fmt.Sprintf("%d", time.Now().UnixMilli())
	oldSec := fmt.Sprintf("%d", time.Now().Add(-10*time.Minute).Unix())
	futureMs := fmt.Sprintf("%d", time.Now().Add(10*time.Minute).UnixMilli())

	if !VerifyTimestampSkew(nowSec, 5*time.Minute) {
		t.Fatalf("current unix seconds should pass")
	}
	if !VerifyTimestampSkew(nowMs, 5*time.Minute) {
		t.Fatalf("current unix milliseconds should pass")
	}
	if VerifyTimestampSkew(oldSec, 5*time.Minute) {
		t.Fatalf("10m old timestamp should be rejected")
	}
	if VerifyTimestampSkew(futureMs, 5*time.Minute) {
		t.Fatalf("10m future timestamp should be rejected")
	}
	if VerifyTimestampSkew("not-a-number", 5*time.Minute) {
		t.Fatalf("non-numeric timestamp should be rejected")
	}

	for _, cmd := range []string{"/new", " /RESET ", "/clear", "新对话", "重置对话"} {
		if !IsResetSessionCommand(cmd) {
			t.Fatalf("expected %q to be recognized as reset command", cmd)
		}
	}
	if IsResetSessionCommand("帮我查一下新对话流程") {
		t.Fatalf("normal prompt must not trigger reset command")
	}
}
