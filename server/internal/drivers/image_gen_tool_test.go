package drivers

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCallOpenAIImageGeneration_B64AndURL(t *testing.T) {
	pngSample := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03}
	b64 := base64.StdEncoding.EncodeToString(pngSample)

	var mode string
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/images/generations":
			if mode == "b64" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"data": []map[string]any{{"b64_json": b64, "revised_prompt": "clean corporate poster"}},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{{"url": srv.URL + "/img/poster.png"}},
			})
		case "/img/poster.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngSample)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	mode = "b64"
	res, err := callOpenAIImageGeneration(context.Background(), srv.URL+"/v1", "sk-test", "gpt-image-2.6-flare", "企业培训海报", "1024x1024", srv.Client())
	if err != nil {
		t.Fatalf("b64 generation failed: %v", err)
	}
	if res.MimeType != "image/png" || res.Ext != "png" || res.RevisedPrompt != "clean corporate poster" {
		t.Fatalf("unexpected b64 result: %+v", res)
	}

	mode = "url"
	res2, err := callOpenAIImageGeneration(context.Background(), srv.URL+"/v1", "sk-test", "gpt-image-2.6-flare", "企业培训海报", "1536x1024", srv.Client())
	if err != nil {
		t.Fatalf("url generation failed: %v", err)
	}
	if len(res2.ImageBytes) != len(pngSample) || res2.Ext != "png" {
		t.Fatalf("unexpected url result: %+v", res2)
	}
}
