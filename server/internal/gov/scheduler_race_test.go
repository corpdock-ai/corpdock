package gov

import (
	"context"
	"sync"
	"testing"

	"github.com/robfig/cron/v3"
)

func TestIssue2_AutomationSchedulerConcurrentStartReloadStop(t *testing.T) {
	s := NewAutomationScheduler(nil, nil)
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			switch idx % 3 {
			case 0:
				_ = s.Reload(context.Background())
			case 1:
				s.Start(context.Background())
			case 2:
				s.Stop()
			}
		}(i)
	}
	wg.Wait()
	s.Stop()
}

func TestIssue2_CronNextRunPopulatedAfterStart(t *testing.T) {
	c := cron.New()
	id, err := c.AddFunc("*/5 * * * *", func() {})
	if err != nil {
		t.Fatalf("AddFunc failed: %v", err)
	}
	if !c.Entry(id).Next.IsZero() {
		t.Fatalf("sanity check: robfig/cron Entry.Next is zero before Start()")
	}
	c.Start()
	defer c.Stop()
	if c.Entry(id).Next.IsZero() {
		t.Fatalf("expected Entry.Next to be populated after Start()")
	}
}
