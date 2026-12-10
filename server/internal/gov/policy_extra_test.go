package gov

import (
	"strings"
	"testing"
)

func TestPolicyEngine_MultiHopPrecedenceAndRedaction(t *testing.T) {
	uSales := UserPrincipal{
		UserID:       "u-sales-1",
		DepartmentID: "dept-east-sales",
		DeptChain:    []string{"dept-east-sales", "dept-sales", "dept-root"},
	}
	resources := []ResourceDescriptor{
		{ID: "conn-erp", Name: "金蝶ERP", Enabled: true, AllowedDeptIDs: []string{"dept-sales"}},
		{ID: "conn-crm", Name: "客户CRM", Enabled: true, AllowedDeptIDs: []string{"dept-root"}},
		{ID: "conn-blocked-scan", Name: "高危插件", Enabled: true, ScanBlocked: true, AllowedDeptIDs: []string{"dept-root"}},
		{ID: "conn-disabled", Name: "已停用插件", Enabled: false, AllowedDeptIDs: []string{"dept-root"}},
		{ID: "conn-cat-hidden", Name: "财务专用", Enabled: true, AllowedDeptIDs: []string{"dept-root"}, CategoryAllowedDeptIDs: []string{"dept-fin"}},
	}
	policies := []PolicyItem{
		{ID: "p-res", ResourceType: "connector", Name: "华东限定白名单", PolicyType: "restrict", TargetResourceIDs: []string{"conn-erp"}, ScopeDeptIDs: []string{"dept-east-sales"}, Enabled: true},
		{ID: "p-blk", ResourceType: "connector", Name: "单人风控屏蔽", PolicyType: "block", TargetResourceIDs: []string{"conn-erp"}, ScopeUserIDs: []string{"u-sales-1"}, Enabled: true},
	}

	// Block beats restrict (屏蔽 > 限定)
	verdicts := EvaluateResourceAccess(uSales, resources, policies)
	byID := map[string]ResourceAccessVerdict{}
	for _, v := range verdicts {
		byID[v.ResourceID] = v
	}
	if byID["conn-erp"].Allowed || byID["conn-erp"].ReasonCode != "blocked_by_policy" {
		t.Fatalf("expected block to beat restrict on conn-erp, got %+v", byID["conn-erp"])
	}
	if byID["conn-crm"].Allowed || byID["conn-crm"].ReasonCode != "not_in_restrict" {
		t.Fatalf("expected restrict exclusion on conn-crm, got %+v", byID["conn-crm"])
	}
	if byID["conn-blocked-scan"].ReasonCode != "scan_blocked" || byID["conn-disabled"].ReasonCode != "disabled" || byID["conn-cat-hidden"].ReasonCode != "category_hidden" {
		t.Fatalf("unexpected static guards: %+v", byID)
	}

	// Without user block, restrict allows conn-erp while excluding conn-crm
	verdicts2 := EvaluateResourceAccess(uSales, resources[:2], policies[:1])
	if !verdicts2[0].Allowed || verdicts2[1].Allowed {
		t.Fatalf("expected restrict to allow conn-erp and deny conn-crm, got %+v", verdicts2)
	}

	// RedactSensitiveText: phone + China ID + OpenAI key + CorpDock cd_sk_ key + PEM private key
	raw := "联系手机号 13812345678，身份证 110101199001011234，密钥 sk-abcdefghijklmnopqrstuvwxyz1234，网关 cd_sk_9876543210abcdef9999，-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAK\n-----END RSA PRIVATE KEY-----"
	redacted, hits := RedactSensitiveText(raw)
	if hits != 5 {
		t.Fatalf("expected 5 redactions, got %d (%q)", hits, redacted)
	}
	for _, secret := range []string{"13812345678", "110101199001011234", "sk-abcdefghijklmnopqrstuvwxyz1234", "cd_sk_9876543210abcdef9999", "MIIEowIBAAK"} {
		if strings.Contains(redacted, secret) {
			t.Fatalf("sensitive token %q leaked after redaction: %q", secret, redacted)
		}
	}
}

func TestSkillZip_BuildAndParseRoundtrip(t *testing.T) {
	files := []SkillFileEntry{
		{
			Path:    "SKILL.md",
			Content: "---\nname: 财务合同审核\ndescription: 自动核查付款与违约条款\n---\n# 财务合同审核\n请按清单逐条检查。",
		},
		{
			Path:    "references/checklist.md",
			Content: "- 账期不超过 30 天\n- 违约金上限 10%",
		},
	}
	zipBytes, err := BuildSkillZip("finance-review", files)
	if err != nil || len(zipBytes) == 0 {
		t.Fatalf("BuildSkillZip failed: %v", err)
	}
	pkg, err := ParseSkillZip(zipBytes)
	if err != nil {
		t.Fatalf("ParseSkillZip failed: %v", err)
	}
	if pkg.Meta["name"] != "财务合同审核" || len(pkg.Files) != 2 || pkg.SHA256 == "" {
		t.Fatalf("unexpected parsed skill zip: meta=%v files=%d sha=%q", pkg.Meta, len(pkg.Files), pkg.SHA256)
	}
}
