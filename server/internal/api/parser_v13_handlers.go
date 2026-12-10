package api

import (
	"encoding/json"
	"net/http"

	"github.com/corpdock-ai/corpdock/server/internal/drivers"
)

// ==================== v1.3.0 WEKNORA DOCREADER PARSER DIAGNOSTICS ====================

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
		dr = drivers.NewWeKnoraDocReaderParser(s.cfg.DocReaderAddr, s.cfg.DocReaderAuthToken, s.store, s.registry.Storage)
	}
	info := dr.Inspect(r.Context(), body.Endpoint, body.AuthToken)
	writeJSON(w, http.StatusOK, info)
}
