package drivers

import (
	"runtime"
	"runtime/debug"
	"sync"

	"github.com/go-ego/gse"
)

var (
	zhSegOnce sync.Once
	zhSeg     gse.Segmenter
	zhSegOK   bool
)

func initChineseSegmenter() {
	zhSegOnce.Do(func() {
		zhSeg.SkipLog = true
		if err := zhSeg.LoadDictEmbed("zh_s"); err == nil {
			zhSegOK = true
			// Release temporary dictionary parsing slices back to the OS so SMB servers keep low steady-state RSS.
			runtime.GC()
			debug.FreeOSMemory()
		}
	})
}

// SegmentChineseSearchWords segments a Chinese query span into meaningful search words
// using the pure-Go gse (Jieba) embedded dictionary in search-engine mode (zero CGO).
func SegmentChineseSearchWords(s string) []string {
	initChineseSegmenter()
	if !zhSegOK {
		return nil
	}
	return zhSeg.CutSearch(s, true)
}
