package gov

import (
	"strings"
	"testing"
)

func TestEvaluateResourceAccessPrecedence(t *testing.T) {
	salesUser := UserPrincipal{UserID: "user-sales1", DepartmentID: "dept-sales"}
	resources := []ResourceDescriptor{
		{ID: "sk-1", Name: "通用数据分析", Enabled: true, AllowedDeptIDs: []string{"dept-root"}},
		{ID: "sk-2", Name: "高危删库脚本", Enabled: true, AllowedDeptIDs: []string{"dept-root"}},
		{ID: "sk-3", Name: "财务专用对账", Enabled: true, AllowedDeptIDs: []string{"dept-fin"}},
		{ID: "sk-4", Name: "研发分类技能", Enabled: true, AllowedDeptIDs: []string{"dept-root"}, CategoryAllowedDeptIDs: []string{"dept-eng"}},
		{ID: "sk-5", Name: "已停用技能", Enabled: false, AllowedDeptIDs: []string{"dept-root"}},
	}

	// Restrict policy allows sk-1 & sk-2 for sales; Block policy blocks sk-2 for sales.
	// Expected: Block > Restrict > Visible+Enabled!
	policies := []PolicyItem{
		{ID: "p1", ResourceType: "skill", Name: "销售部白名单", PolicyType: "restrict", TargetResourceIDs: []string{"sk-1", "sk-2"}, ScopeDeptIDs: []string{"dept-sales"}, Enabled: true},
		{ID: "p2", ResourceType: "skill", Name: "屏蔽高危技能", PolicyType: "block", TargetResourceIDs: []string{"sk-2"}, ScopeUserIDs: []string{"user-sales1"}, Enabled: true},
	}

	verdicts := EvaluateResourceAccess(salesUser, resources, policies)
	byID := map[string]ResourceAccessVerdict{}
	for _, v := range verdicts {
		byID[v.ResourceID] = v
	}

	if !byID["sk-1"].Allowed {
		t.Fatalf("expected sk-1 allowed, got %+v", byID["sk-1"])
	}
	if byID["sk-2"].Allowed || byID["sk-2"].ReasonCode != "blocked_by_policy" {
		t.Fatalf("expected sk-2 blocked_by_policy (Block > Restrict), got %+v", byID["sk-2"])
	}
	if byID["sk-3"].Allowed || byID["sk-3"].ReasonCode != "scope_hidden" {
		t.Fatalf("expected sk-3 scope_hidden, got %+v", byID["sk-3"])
	}
	if byID["sk-4"].Allowed || byID["sk-4"].ReasonCode != "category_hidden" {
		t.Fatalf("expected sk-4 category_hidden, got %+v", byID["sk-4"])
	}
	if byID["sk-5"].Allowed || byID["sk-5"].ReasonCode != "disabled" {
		t.Fatalf("expected sk-5 disabled, got %+v", byID["sk-5"])
	}

	// Multiple restrict policies MUST intersect!
	policies = append(policies, PolicyItem{
		ID: "p3", ResourceType: "skill", Name: "二次收窄", PolicyType: "restrict",
		TargetResourceIDs: []string{"sk-2"}, ScopeDeptIDs: []string{"dept-sales"}, Enabled: true,
	})
	v2 := EvaluateResourceAccess(salesUser, resources, policies)
	if v2[0].Allowed || v2[0].ReasonCode != "not_in_restrict" {
		t.Fatalf("expected intersection of two restrict policies to deny sk-1, got %+v", v2[0])
	}
}

func TestRedactSensitiveText(t *testing.T) {
	in := "联系手机号 13812345678，身份证 310115199001011234，密钥 sk-1234567890abcdef123456"
	out, n := RedactSensitiveText(in)
	if n != 3 {
		t.Fatalf("expected 3 redactions, got %d (%s)", n, out)
	}
	if strings.Contains(out, "13812345678") || strings.Contains(out, "310115199001011234") || strings.Contains(out, "sk-1234567890abcdef123456") {
		t.Fatalf("sensitive data leaked: %s", out)
	}
}

func TestCustomDLPTermsRedaction(t *testing.T) {
	defer SetCustomDLPTerms(nil)
	SetCustomDLPTerms([]string{"ProjectTitan", "高管薪资明细"})
	in := "机密：projecttitan 的预算与高管薪资明细严禁外传"
	out, hits, bd := RedactSensitiveTextDetailed(in)
	if hits != 2 || bd["custom_terms"] != 2 {
		t.Fatalf("expected 2 custom term redactions, got hits=%d bd=%v out=%s", hits, bd, out)
	}
	if strings.Contains(strings.ToLower(out), "projecttitan") || strings.Contains(out, "高管薪资明细") {
		t.Fatalf("custom confidential term leaked: %s", out)
	}
}
