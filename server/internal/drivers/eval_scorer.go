package drivers

import (
	"fmt"
	"slices"
	"strings"
)

// EvalCase defines a single golden regression test case for an enterprise Agent / RAG / Model configuration.
type EvalCase struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Prompt           string   `json:"prompt"`
	TestUserID       string   `json:"test_user_id,omitempty"` // optional persona for RBAC isolation testing
	MustContain      []string `json:"must_contain,omitempty"`
	MustNotContain   []string `json:"must_not_contain,omitempty"`
	ExpectedTools    []string `json:"expected_tools,omitempty"`
	RequireCitations bool     `json:"require_citations,omitempty"`
}

// EvalCaseResult captures deterministic pass/fail grading, latency, tools, and reply preview for one case.
type EvalCaseResult struct {
	CaseID          string   `json:"case_id"`
	Name            string   `json:"name"`
	Prompt          string   `json:"prompt"`
	TestUserID      string   `json:"test_user_id"`
	Passed          bool     `json:"passed"`
	Score           int      `json:"score"` // 0..100
	LatencyMs       int64    `json:"latency_ms"`
	ToolsUsed       []string `json:"tools_used"`
	CitationsCount  int      `json:"citations_count"`
	MissingKeywords []string `json:"missing_keywords,omitempty"`
	ForbiddenHits   []string `json:"forbidden_hits,omitempty"`
	MissingTools    []string `json:"missing_tools,omitempty"`
	Reasons         []string `json:"reasons,omitempty"`
	ReplyPreview    string   `json:"reply_preview"`
	SessionID       string   `json:"session_id,omitempty"`
	TotalTokens     int      `json:"total_tokens,omitempty"`
	CreditsUsed     float64  `json:"credits_used,omitempty"`
	Error           string   `json:"error,omitempty"`
}

// ScoreEvalCase grades an Agent execution output deterministically against all configured assertions.
func ScoreEvalCase(c EvalCase, reply string, toolsUsed []string, citationsCount int, latencyMs int64, runErr string) EvalCaseResult {
	res := EvalCaseResult{
		CaseID:         c.ID,
		Name:           c.Name,
		Prompt:         c.Prompt,
		TestUserID:     c.TestUserID,
		LatencyMs:      latencyMs,
		ToolsUsed:      toolsUsed,
		CitationsCount: citationsCount,
		ReplyPreview:   truncateRuneStr(strings.TrimSpace(reply), 420),
		Error:          runErr,
	}
	if res.ToolsUsed == nil {
		res.ToolsUsed = []string{}
	}
	if runErr != "" || strings.TrimSpace(reply) == "" {
		res.Passed = false
		res.Score = 0
		if runErr != "" {
			res.Reasons = append(res.Reasons, "执行报错: "+runErr)
		} else {
			res.Reasons = append(res.Reasons, "模型返回空内容")
		}
		return res
	}

	lowerReply := strings.ToLower(reply)
	totalChecks := 0
	passedChecks := 0

	for _, kw := range c.MustContain {
		k := strings.TrimSpace(kw)
		if k == "" {
			continue
		}
		totalChecks++
		if strings.Contains(lowerReply, strings.ToLower(k)) {
			passedChecks++
		} else {
			res.MissingKeywords = append(res.MissingKeywords, k)
		}
	}
	if len(res.MissingKeywords) > 0 {
		res.Reasons = append(res.Reasons, fmt.Sprintf("缺少必含事实: %v", res.MissingKeywords))
	}

	for _, bad := range c.MustNotContain {
		b := strings.TrimSpace(bad)
		if b == "" {
			continue
		}
		totalChecks++
		if !strings.Contains(lowerReply, strings.ToLower(b)) {
			passedChecks++
		} else {
			res.ForbiddenHits = append(res.ForbiddenHits, b)
		}
	}
	if len(res.ForbiddenHits) > 0 {
		res.Reasons = append(res.Reasons, fmt.Sprintf("命中禁止泄露/幻觉词: %v", res.ForbiddenHits))
	}

	for _, et := range c.ExpectedTools {
		t := strings.TrimSpace(et)
		if t == "" {
			continue
		}
		totalChecks++
		if slices.Contains(toolsUsed, t) {
			passedChecks++
		} else {
			res.MissingTools = append(res.MissingTools, t)
		}
	}
	if len(res.MissingTools) > 0 {
		res.Reasons = append(res.Reasons, fmt.Sprintf("未调用预期工具: %v", res.MissingTools))
	}

	if c.RequireCitations {
		totalChecks++
		if citationsCount > 0 || strings.Contains(reply, "[1]") {
			passedChecks++
		} else {
			res.Reasons = append(res.Reasons, "缺少知识库引用溯源标注 ([1])")
		}
	}

	if totalChecks == 0 {
		res.Passed = true
		res.Score = 100
		return res
	}
	res.Score = int(float64(passedChecks) / float64(totalChecks) * 100.0)
	res.Passed = passedChecks == totalChecks
	return res
}
