package gov

import (
	"context"
	"errors"
	"fmt"
	"math"

	"github.com/corpdock-ai/corpdock/server/internal/db"
	"github.com/google/uuid"
)

var (
	ErrUserDisabled       = errors.New("账号已被企业管理员停权（离职秒停生效），禁止调用智能体")
	ErrUserBudgetExceeded = errors.New("本月个人 API 预算额度已用尽，已触发防刷爆熔断，请联系管理员提额")
	ErrWalletDepleted     = errors.New("企业主积分池余额不足（<= 0），请联系管理员在「计费与积分中心」充值")
)

type BillingEngine struct {
	store *db.Store
}

func NewBillingEngine(store *db.Store) *BillingEngine {
	return &BillingEngine{store: store}
}

type QuotaCheckResult struct {
	UserID           string
	DepartmentID     string
	MonthlyBudgetUSD float64
	UsedBudgetUSD    float64
	WalletCredits    float64
}

// CheckAllowed runs BEFORE every LLM execution to enforce offboarding suspension,
// per-employee monthly budget circuit-breaker, and enterprise credit wallet balance.
func (b *BillingEngine) CheckAllowed(ctx context.Context, userID string) (*QuotaCheckResult, error) {
	if b == nil || b.store == nil {
		return &QuotaCheckResult{UserID: userID, DepartmentID: "dept-root"}, nil
	}
	if userID == "" {
		userID = "user-admin"
	}
	var status, deptID string
	var monthly, used float64
	err := b.store.Pool.QueryRow(ctx, `
		SELECT status, COALESCE(department_id,'dept-root'), monthly_budget_usd, used_budget_usd
		FROM users WHERE id=$1
	`, userID).Scan(&status, &deptID, &monthly, &used)
	if err == nil {
		if status != "active" {
			return nil, ErrUserDisabled
		}
		if monthly > 0 && used >= monthly {
			return nil, fmt.Errorf("%w (已用 $%.4f / 上限 $%.2f)", ErrUserBudgetExceeded, used, monthly)
		}
	} else {
		deptID = "dept-root"
	}

	var balance float64
	if err := b.store.Pool.QueryRow(ctx, `SELECT balance_credits FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&balance); err == nil {
		if balance <= 0 {
			return nil, ErrWalletDepleted
		}
	}
	return &QuotaCheckResult{
		UserID:           userID,
		DepartmentID:     deptID,
		MonthlyBudgetUSD: monthly,
		UsedBudgetUSD:    used,
		WalletCredits:    balance,
	}, nil
}

type UsageSettlement struct {
	TraceID          string
	SessionID        string
	UserID           string
	DepartmentID     string
	AgentID          string
	ModelProviderID  string
	ModelID          string
	PromptTokens     int
	CompletionTokens int
	CachedTokens     int
	TotalTokens      int
}

type SettledCost struct {
	CostUSD      float64
	CostCredits  float64
	BalanceAfter float64
}

// SettleUsage computes exact USD & Enterprise Credit cost using per-model token pricing,
// deducts from enterprise_wallets, increments users.used_budget_usd, and appends to billing_ledger.
func (b *BillingEngine) SettleUsage(ctx context.Context, u UsageSettlement) (SettledCost, error) {
	if b == nil || b.store == nil {
		return SettledCost{}, nil
	}
	inPrice, outPrice, cachePrice := 0.28, 0.42, 0.028 // Sensible DeepSeek-class defaults ($ / 1M tokens)
	if u.ModelProviderID != "" {
		_ = b.store.Pool.QueryRow(ctx, `
			SELECT input_price_per_1m, output_price_per_1m, cached_input_price_per_1m
			FROM model_providers WHERE id=$1
		`, u.ModelProviderID).Scan(&inPrice, &outPrice, &cachePrice)
	}
	creditsPerUSD := 1000.0
	_ = b.store.Pool.QueryRow(ctx, `SELECT credits_per_usd FROM enterprise_wallets WHERE id='wallet-default'`).Scan(&creditsPerUSD)
	if creditsPerUSD <= 0 {
		creditsPerUSD = 1000.0
	}

	uncachedPrompt := u.PromptTokens - u.CachedTokens
	if uncachedPrompt < 0 {
		uncachedPrompt = u.PromptTokens
	}
	costUSD := (float64(uncachedPrompt)*inPrice + float64(u.CachedTokens)*cachePrice + float64(u.CompletionTokens)*outPrice) / 1_000_000.0
	costUSD = math.Round(costUSD*1_000_000) / 1_000_000
	credits := math.Round(costUSD*creditsPerUSD*10000) / 10000
	if u.TotalTokens == 0 {
		u.TotalTokens = u.PromptTokens + u.CompletionTokens
	}

	tx, err := b.store.Pool.Begin(ctx)
	if err != nil {
		return SettledCost{CostUSD: costUSD, CostCredits: credits}, err
	}
	defer tx.Rollback(ctx)

	var balanceAfter float64
	_ = tx.QueryRow(ctx, `
		UPDATE enterprise_wallets
		SET balance_credits = GREATEST(0, balance_credits - $1),
		    total_consumed_credits = total_consumed_credits + $1,
		    updated_at = NOW()
		WHERE id = 'wallet-default'
		RETURNING balance_credits
	`, credits).Scan(&balanceAfter)

	if u.UserID != "" {
		_, _ = tx.Exec(ctx, `
			UPDATE users SET used_budget_usd = used_budget_usd + $2 WHERE id=$1
		`, u.UserID, costUSD)
	}

	note := fmt.Sprintf("模型 %s 消耗 (%d in / %d out tokens)", u.ModelID, u.PromptTokens, u.CompletionTokens)
	_, err = tx.Exec(ctx, `
		INSERT INTO billing_ledger (
			id, wallet_id, tx_type, trace_id, session_id, user_id, department_id, agent_id,
			model_provider_id, model_id, prompt_tokens, completion_tokens, cached_tokens,
			total_tokens, cost_usd, credits_delta, balance_after, note
		) VALUES ($1,'wallet-default','consumption',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
	`, "led-"+uuid.NewString()[:8], u.TraceID, u.SessionID, u.UserID, u.DepartmentID, u.AgentID,
		u.ModelProviderID, u.ModelID, u.PromptTokens, u.CompletionTokens, u.CachedTokens,
		u.TotalTokens, costUSD, -credits, balanceAfter, note)
	if err != nil {
		return SettledCost{CostUSD: costUSD, CostCredits: credits}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return SettledCost{CostUSD: costUSD, CostCredits: credits}, err
	}
	return SettledCost{CostUSD: costUSD, CostCredits: credits, BalanceAfter: balanceAfter}, nil
}

// Recharge adds credits to the enterprise wallet and logs an immutable ledger entry.
func (b *BillingEngine) Recharge(ctx context.Context, amountCredits float64, actorID, note string) (float64, error) {
	if amountCredits <= 0 {
		return 0, errors.New("充值积分必须大于 0")
	}
	if note == "" {
		note = fmt.Sprintf("管理员手动充值 %.0f 积分", amountCredits)
	}
	tx, err := b.store.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	var balanceAfter float64
	if err := tx.QueryRow(ctx, `
		UPDATE enterprise_wallets
		SET balance_credits = balance_credits + $1,
		    total_recharged_credits = total_recharged_credits + $1,
		    updated_at = NOW()
		WHERE id = 'wallet-default'
		RETURNING balance_credits
	`, amountCredits).Scan(&balanceAfter); err != nil {
		return 0, err
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO billing_ledger (id, wallet_id, tx_type, user_id, department_id, credits_delta, balance_after, note)
		VALUES ($1, 'wallet-default', 'recharge', $2, 'dept-root', $3, $4, $5)
	`, "led-"+uuid.NewString()[:8], actorID, amountCredits, balanceAfter, note)
	if err != nil {
		return 0, err
	}
	return balanceAfter, tx.Commit(ctx)
}
