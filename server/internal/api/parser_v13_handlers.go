package api

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
	"github.com/corpdock-ai/corpdock/server/internal/security"
)

// ==================== v1.3 -> v2.0 WEKNORA DOCREADER PARSER CATALOG & OVERRIDES ====================

func (s *Server) handleGetParserInfo(w http.ResponseWriter, r *http.Request) {
	dr, ok := s.registry.Parser.(*drivers.WeKnoraDocReaderParser)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":     true,
			"driver": s.registry.Parser.Name(),
		})
		return
	}
	info := dr.Inspect(r.Context(), "", "")
	writeJSON(w, http.StatusOK, map[string]any{
		"driver": s.registry.Parser.Name(),
		"info":   info,
	})
}

func (s *Server) handleTestParser(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Endpoint  string `json:"endpoint"`
		AuthToken string `json:"auth_token"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	dr, ok := s.registry.Parser.(*drivers.WeKnoraDocReaderParser)
	if !ok {
		dr = drivers.NewWeKnoraDocReaderParser(s.cfg.DocReaderAddr, s.cfg.DocReaderAuthToken, s.store, s.registry.Storage).WithVault(s.vault)
	}
	info := dr.Inspect(r.Context(), body.Endpoint, body.AuthToken)
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleListParserEngines(w http.ResponseWriter, r *http.Request) {
	dr, ok := s.registry.Parser.(*drivers.WeKnoraDocReaderParser)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"engines": []any{}, "overrides": map[string]any{}})
		return
	}
	info, catalog, overrides := dr.Catalog(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"connected": info.OK,
		"info":      info,
		"engines":   catalog,
		"overrides": overrides,
	})
}

func (s *Server) handleUpdateParserEngines(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BuiltinAddr           *string `json:"builtin_addr"`
		MinerUEndpoint        *string `json:"mineru_endpoint"`
		MinerUAPIKey          string  `json:"mineru_api_key"`
		MinerUCloudAPIKey     string  `json:"mineru_cloud_api_key"`
		PaddleOCRVLEndpoint   *string `json:"paddleocr_vl_endpoint"`
		PaddleOCRVLModel      *string `json:"paddleocr_vl_model"`
		PaddleOCRVLCloudKey   string  `json:"paddleocr_vl_cloud_api_key"`
		OpenDataLoaderEnabled *bool   `json:"opendataloader_enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	dr, ok := s.registry.Parser.(*drivers.WeKnoraDocReaderParser)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "parser driver does not support engine overrides"})
		return
	}
	cur := dr.LoadOverrides(r.Context())
	if body.BuiltinAddr != nil && strings.TrimSpace(*body.BuiltinAddr) != "" {
		cur.BuiltinAddr = strings.TrimSpace(*body.BuiltinAddr)
	}
	if body.MinerUEndpoint != nil {
		ep := strings.TrimSpace(*body.MinerUEndpoint)
		if ep != "" {
			if err := security.ValidateServiceEndpointURL(ep); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "MinerU 地址非法: " + err.Error()})
				return
			}
		}
		cur.MinerUEndpoint = ep
	}
	if strings.TrimSpace(body.MinerUAPIKey) != "" {
		enc, err := s.vault.Encrypt(strings.TrimSpace(body.MinerUAPIKey))
		if err == nil {
			cur.MinerUAPIKeyEncrypted = enc
		}
	}
	if strings.TrimSpace(body.MinerUCloudAPIKey) != "" {
		enc, err := s.vault.Encrypt(strings.TrimSpace(body.MinerUCloudAPIKey))
		if err == nil {
			cur.MinerUCloudAPIKeyEncrypted = enc
		}
	}
	if body.PaddleOCRVLEndpoint != nil {
		ep := strings.TrimSpace(*body.PaddleOCRVLEndpoint)
		if ep != "" {
			if err := security.ValidateServiceEndpointURL(ep); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "PaddleOCR-VL 地址非法: " + err.Error()})
				return
			}
		}
		cur.PaddleOCRVLEndpoint = ep
	}
	if body.PaddleOCRVLModel != nil {
		cur.PaddleOCRVLModel = strings.TrimSpace(*body.PaddleOCRVLModel)
	}
	if strings.TrimSpace(body.PaddleOCRVLCloudKey) != "" {
		enc, err := s.vault.Encrypt(strings.TrimSpace(body.PaddleOCRVLCloudKey))
		if err == nil {
			cur.PaddleOCRVLCloudAPIKeyEnc = enc
		}
	}
	if body.OpenDataLoaderEnabled != nil {
		cur.OpenDataLoaderEnabled = *body.OpenDataLoaderEnabled
	}

	raw, _ := json.Marshal(cur)
	_, err := s.store.Pool.Exec(r.Context(), `
		INSERT INTO system_settings (key, value, updated_at) VALUES ('parser_engine_overrides', $1::jsonb, NOW())
		ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=NOW()
	`, string(raw))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	// Keep pluggable_modules.doc_parser.endpoint in sync when builtin_addr changes
	if body.BuiltinAddr != nil && strings.TrimSpace(*body.BuiltinAddr) != "" {
		_, _ = s.store.Pool.Exec(r.Context(), `
			UPDATE system_settings
			SET value = jsonb_set(value, '{doc_parser,endpoint}', to_jsonb($1::text)), updated_at = NOW()
			WHERE key = 'pluggable_modules'
		`, cur.BuiltinAddr)
	}
	s.audit(r.Context(), r, "update_parser_engines", "system_settings", "parser_engine_overrides", map[string]any{
		"builtin_addr": cur.BuiltinAddr, "mineru_endpoint": cur.MinerUEndpoint, "paddleocr_vl_endpoint": cur.PaddleOCRVLEndpoint,
	})
	info, catalog, overrides := dr.Catalog(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"status":    "saved",
		"connected": info.OK,
		"info":      info,
		"engines":   catalog,
		"overrides": overrides,
	})
}
